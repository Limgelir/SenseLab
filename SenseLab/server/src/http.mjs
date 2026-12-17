import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { ApiError } from './learning.mjs';
import { createStore } from './store.mjs';
import { json as canonical } from '../../tools/practice-core.mjs';

const maxBytes = 8192;
const json = (res,status,body) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'JSON_REQUIRED');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > maxBytes) throw new ApiError(413,'PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks))); }
  catch { throw new ApiError(400,'INVALID_JSON'); }
}

function profileId(req) {
  const id = req.headers['x-profile-id'];
  if (!id) throw new ApiError(400,'MISSING_PROFILE');
  if (!/^[a-z0-9_-]{1,48}$/i.test(id)) throw new ApiError(400,'INVALID_PROFILE');
  return id;
}

const frame = (type,data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
function createFeed(store) {
  const peers = new Set();
  function send(res,chunk) {
    // A slow observer reconnects to a fresh snapshot instead of delaying writers.
    if (res.writableLength>256*1024) res.end();
    else res.write(chunk);
  }
  const heartbeats = setInterval(()=>{
    for(const res of peers) send(res,': keep-alive\n\n');
  }, 15000);
  heartbeats.unref();
  return {
    connect(res) {
      const snapshot = store.snapshot();
      res.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform'});
      peers.add(res);
      res.once('close',()=>peers.delete(res));
      send(res,'retry: 1500\n\n' + frame('snapshot',snapshot));
    },
    notify(profileId,request,result,fresh=true) {
      if (!peers.size || !store.publishable(profileId)) return;
      const snapshot = store.snapshot();
      const signal = frame('attempt', {
        profileId, sequence:request.sequence, questionId:request.questionId,
        nextQuestionId:result.nextQuestionId, reason:result.reason, savedCount:snapshot.savedCount
      });
      const message = (fresh?signal:'') + frame('snapshot',snapshot);
      for(const res of peers) send(res, message);
    },
    close() {
      clearInterval(heartbeats);
      for (const res of peers) res.end();
      peers.clear();
    }
  };
}

const api = new Map([
  ['/health','GET'],['/v1/pack','GET'],['/v1/attempts','POST'],['/v1/summary','GET'],['/v1/review','GET'],
  ['/v2/attempts','POST'],...['manifest','pack','catalog','summary','review','next','history','state'].map(k=>['/v2/'+k,'GET'])
]);

function queryFields(url) {
  if (!url.includes('?')) return {};
  const params=new URLSearchParams(url.slice(url.indexOf('?')+1));
  if (params.size!==new Set(params.keys()).size) throw new ApiError(400,'DUPLICATE_QUERY');
  return Object.fromEntries(params);
}

export async function start({filename, port=0, demo=false, releases=[], onError=err=>console.error(err.message)}) {
  const dashboard = demo ? readFileSync(new URL('../public/demo.html',import.meta.url)) : null;
  const board = demo ? readFileSync(new URL('../public/demo-v2.html',import.meta.url)) : null;
  const store = createStore(filename,undefined,{demo,releases});
  const multi = store.multi;
  const feed = demo ? createFeed(store) : null;
  const live = demo && multi ? createFeed(multi) : null;
  const routes = new Map(api);
  if (demo) {
    routes.set('/demo','GET');
    routes.set('/demo/events','GET');
    routes.set('/demo/v2','GET');
    routes.set('/demo/v2/events','GET');
  }
  const server = createServer({requestTimeout:10000,headersTimeout:8000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      const host = req.headers.host;
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host ?? '') ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)) throw new ApiError(403,'LOCAL_ONLY');
      const path = req.url.split('?')[0];
      if (!routes.has(path)) throw new ApiError(404,'NOT_FOUND');
      if (req.method !== routes.get(path)) {
        res.setHeader('Allow',routes.get(path));
        throw new ApiError(405,'METHOD_NOT_ALLOWED');
      }
      if (!multi && (path.startsWith('/v2/') || path.startsWith('/demo/v2'))) {
        throw new ApiError(409,'UPGRADE_COPY_REQUIRED');
      }
      switch (path) {
        case '/v2/manifest':
        case '/v2/catalog':
        case '/v2/pack': {
          const {packVersion,...extra}=queryFields(req.url);
          if (Object.keys(extra).length || (packVersion!==undefined && !/^[1-9]\d{0,14}$/.test(packVersion))) {
            throw new ApiError(400,'INVALID_QUERY');
          }
          const pack=multi.packs.get(packVersion===undefined?undefined:Number(packVersion));
          if (path==='/v2/manifest') return json(res,200,{...pack.manifest,available:multi.packs.versions()});
          res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
          return res.end(canonical(path==='/v2/catalog'?pack.catalog:pack.rows));
        }
        case '/v2/state': return json(res,200,multi.stateFor(profileId(req)));
        case '/v2/summary': return json(res,200,multi.summary(profileId(req)));
        case '/v2/review': return json(res,200,multi.review(profileId(req)));
        case '/v2/history': return json(res,200,{items:multi.history(profileId(req))});
        case '/v2/next': {
          const fields=queryFields(req.url);
          fields.mode??='smart';
          fields.selectedAt??=new Date().toISOString();
          return json(res,200,multi.next(profileId(req),fields));
        }
        case '/demo/v2':
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
          return res.end(board);
        case '/demo/v2/events': return live.connect(res);
        case '/health': return json(res,200,store.health());
        case '/v1/pack': return json(res,200,store.pack);
        case '/v1/summary': return json(res,200,store.summary(profileId(req)));
        case '/v1/review': return json(res,200,store.review(profileId(req)));
        case '/demo':
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
          return res.end(dashboard);
        case '/demo/events': return feed.connect(res);
        case '/v2/attempts':
        case '/v1/attempts': {
          const profile = profileId(req);
          const input = await readBody(req);
          const v2 = path==='/v2/attempts';
          const {response,fresh} = (v2?multi:store).submit(profile,input);
          const observer = v2?live:feed;
          // A lost response or a failed observer cannot change a committed grade.
          if ((fresh || v2) && observer) {
            try { observer.notify(profile,input,response,fresh); }
            catch(err) { onError(err); }
          }
          res.setHeader('X-Idempotent-Replay', fresh ? 'false' : 'true');
          return json(res,200,response);
        }
      }
    } catch(err) {
      if (!req.complete) req.resume();
      if (res.destroyed) return;
      if (res.headersSent) return res.end();
      if (err instanceof ApiError) return json(res,err.status,err.body);
      onError(err);
      json(res,500,{code:'STORAGE_ERROR'});
    }
  });
  function cleanup() { feed?.close(); live?.close(); store.close(); }
  try {
    server.listen(port,'127.0.0.1');
    await once(server,'listening');
  } catch(err) {
    cleanup();
    throw err;
  }
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    multi: Boolean(multi),
    async close() {
      // Stop accepting connections, then finish both feeds. An HTTP keep-alive socket
      // can become idle just after close() scans it, especially on Chromium reconnect.
      const stop = new Promise(resolve=>server.close(resolve));
      feed?.close();
      live?.close();
      server.closeIdleConnections();
      const deadline=setTimeout(()=>server.closeAllConnections(),1200);
      try { await stop; }
      finally { clearTimeout(deadline); store.close(); }
    }
  };
}
