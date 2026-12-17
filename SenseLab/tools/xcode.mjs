// Reproducible, relative, dependency-free Xcode project. Keep IDs stable across rebuilds.
import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {root,assets} from './ios-assets.mjs';

const id=key=>createHash('sha256').update('SenseLab/'+key).digest('hex').slice(0,24).toUpperCase();
const serialize=(value,n=0)=>{
  const pad='\t'.repeat(n), indent=pad+'\t';
  if(Array.isArray(value)) return '('+value.map(v=>'\n'+indent+serialize(v,n+1)+',').join('')+'\n'+pad+')';
  if(typeof value==='object')return '{\n'+Object.entries(value).map(([k,v])=>indent+k+' = '+serialize(v,n+1)+';\n').join('')+pad+'}';
  return /^[A-Za-z0-9_]+$/.test(value)?String(value):JSON.stringify(value);
};
function enumerate(folder,prefix=''){
  return readdirSync(join(folder,prefix),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1).flatMap(e=>{
    const path=prefix+e.name;
    if (e.name.startsWith('.'))return [];
    return e.isDirectory()&&!e.name.endsWith('.xcassets')?enumerate(folder,path+'/'):[path];
  });
}
export function project(dir=root,build=false){
  const resources=assets(dir,build);
  const folder=join(dir,'ios'),projectName='SenseLab.xcodeproj';
  const objects={};
  function item(key,isa,fields){
    const ref=id(key);
    assert.ok(!objects[ref],key);
    objects[ref]={isa,...fields};
    return ref;
  }
  const configurations=(key,base,debug={},release={})=>item('configs/'+key,'XCConfigurationList',{
    buildConfigurations:['Debug','Release'].map(name=>item(key+'/'+name,'XCBuildConfiguration',{
      buildSettings:{...base,...(name==='Debug'?debug:release)},name})),
    defaultConfigurationIsVisible:0,defaultConfigurationName:'Release'});
  const projectID=id('project');
  const common=configurations('common',{
    ALWAYS_SEARCH_USER_PATHS:'NO',CLANG_ENABLE_MODULES:'YES',CLANG_ENABLE_OBJC_ARC:'YES',
    IPHONEOS_DEPLOYMENT_TARGET:'17.0',SDKROOT:'iphoneos',SWIFT_VERSION:'5.0',TARGETED_DEVICE_FAMILY:'1',
    SUPPORTED_PLATFORMS:'iphoneos iphonesimulator',SUPPORTS_MACCATALYST:'NO',CODE_SIGN_STYLE:'Automatic',
    CURRENT_PROJECT_VERSION:'1',MARKETING_VERSION:'1.0',SWIFT_EMIT_LOC_STRINGS:'YES'
  },{SWIFT_OPTIMIZATION_LEVEL:'-Onone',ENABLE_TESTABILITY:'YES',ONLY_ACTIVE_ARCH:'YES',
    DEBUG_INFORMATION_FORMAT:'dwarf',SWIFT_ACTIVE_COMPILATION_CONDITIONS:'DEBUG $(inherited)'},
  {SWIFT_OPTIMIZATION_LEVEL:'-O',SWIFT_COMPILATION_MODE:'wholemodule',DEBUG_INFORMATION_FORMAT:'dwarf-with-dsym'});
  const targets=[],groups=[],products=[],counts=[];
  for(const name of ['SenseLab','SenseLabTests']){
    const test=name.endsWith('Tests');
    const files=enumerate(join(folder,name)),refs=[],src=[],res=[];
    const types={swift:'sourcecode.swift',json:'text.json',png:'image.png',plist:'text.plist.xml',xcassets:'folder.assetcatalog'};
    for(const file of files){
      const ext=file.split('.').pop(),key=name+'/'+file;
      assert.ok(types[ext],'不支持的工程文件 '+file);
      const reference=item('file/'+key,'PBXFileReference',{lastKnownFileType:types[ext],path:file,sourceTree:'<group>'});
      refs.push(reference);
      if(file==='Info.plist')continue;
      if(ext!=='swift') assert.ok(test?resources.fixtures.includes(file.slice(9))&&file.startsWith('Fixtures/'):
        file==='Assets.xcassets'||(file.startsWith('Resources/')&&resources.runtime.includes(file.slice(10))),'资源越界 '+file);
      const ref=item('build/'+key,'PBXBuildFile',{fileRef:reference});
      (ext==='swift'?src:res).push(ref);
    }
    assert.ok(src.length&&res.length);
    counts.push({name,sources:src.length,resources:res.length});
    groups.push(item('group/'+name,'PBXGroup',{children:refs,path:name,sourceTree:'<group>'}));
    const phases=[['Sources',src],['Frameworks',[]],['Resources',res]].map(([kind,files])=>
      item('phase/'+name+kind,'PBX'+kind+'BuildPhase',{buildActionMask:2147483647,files,runOnlyForDeploymentPostprocessing:0}));
    const product=item('product/'+name,'PBXFileReference',{explicitFileType:test?'wrapper.cfbundle':'wrapper.application',
      includeInIndex:0,path:name+(test?'.xctest':'.app'),sourceTree:'BUILT_PRODUCTS_DIR'});
    products.push(product);
    const dependencies=[];
    if(test){
      const targetProxy=item('proxy','PBXContainerItemProxy',{containerPortal:projectID,proxyType:1,remoteGlobalIDString:targets[0],remoteInfo:'SenseLab'});
      dependencies.push(item('dependency','PBXTargetDependency',{target:targets[0],targetProxy}));
    }
    const config=configurations(name,{
      PRODUCT_BUNDLE_IDENTIFIER:test?'edu.senselab.study.tests':'edu.senselab.study',PRODUCT_NAME:'$(TARGET_NAME)',
      LD_RUNPATH_SEARCH_PATHS:test?'$(inherited) @executable_path/Frameworks @loader_path/Frameworks':'$(inherited) @executable_path/Frameworks',
      ...(test?{GENERATE_INFOPLIST_FILE:'YES',BUNDLE_LOADER:'$(TEST_HOST)',TEST_HOST:'$(BUILT_PRODUCTS_DIR)/SenseLab.app/SenseLab'}:
        {INFOPLIST_FILE:'SenseLab/Info.plist',GENERATE_INFOPLIST_FILE:'NO',COMPRESS_PNG_FILES:'NO',ASSETCATALOG_COMPILER_APPICON_NAME:'AppIcon'})
    });
    targets.push(item('target/'+name,'PBXNativeTarget',{buildConfigurationList:config,buildPhases:phases,buildRules:[],
      dependencies,name,productName:name,productReference:product,productType:test?'com.apple.product-type.bundle.unit-test':'com.apple.product-type.application'}));
  }
  const productRefGroup=item('products','PBXGroup',{children:products,name:'Products',sourceTree:'<group>'});
  const mainGroup=item('root','PBXGroup',{children:[...groups,productRefGroup],sourceTree:'<group>'});
  item('project','PBXProject',{attributes:{BuildIndependentTargetsInParallel:'YES',TargetAttributes:{
    [targets[0]]:{CreatedOnToolsVersion:'16.0'},[targets[1]]:{CreatedOnToolsVersion:'16.0',TestTargetID:targets[0]}}},
    buildConfigurationList:common,compatibilityVersion:'Xcode 14.0',developmentRegion:'zh-Hans',hasScannedForEncodings:0,
    knownRegions:['zh-Hans','en','Base'],mainGroup,productRefGroup,projectDirPath:'',projectRoot:'',targets});
  const pbx='// !$*UTF8*$!\n'+serialize({archiveVersion:1,classes:{},objectVersion:56,objects,rootObject:projectID})+'\n';
  const ref=(test=false)=>`<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${targets[test?1:0]}" BuildableName="${test?'SenseLabTests.xctest':'SenseLab.app'}" BlueprintName="${test?'SenseLabTests':'SenseLab'}" ReferencedContainer="container:SenseLab.xcodeproj"/>`;
  const scheme=`<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="1600" version="1.7">
  <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES">
    <BuildActionEntries>
      <BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">${ref()}</BuildActionEntry>
      <BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">${ref(true)}</BuildActionEntry>
    </BuildActionEntries>
  </BuildAction>
  <TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES">
    <Testables><TestableReference skipped="NO" parallelizable="NO">${ref(true)}</TestableReference></Testables>
    <MacroExpansion>${ref()}</MacroExpansion>
  </TestAction>
  <LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO" ignoresPersistentStateOnLaunch="NO" debugDocumentVersioning="YES" allowLocationSimulation="YES">
    <BuildableProductRunnable runnableDebuggingMode="0">${ref()}</BuildableProductRunnable>
  </LaunchAction>
  <ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" useCustomWorkingDirectory="NO"><BuildableProductRunnable runnableDebuggingMode="0">${ref()}</BuildableProductRunnable></ProfileAction>
  <AnalyzeAction buildConfiguration="Debug"/>
  <ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/>
</Scheme>
`;
  for (const [name,body] of [['project.pbxproj',pbx],['xcshareddata/xcschemes/SenseLab.xcscheme',scheme]]){
    const path=join(folder,projectName,name);
    if(build){mkdirSync(dirname(path),{recursive:true});writeFileSync(path,body);}
    assert.equal(readFileSync(path,'utf8')===body,true,'工程或共享 Scheme 不一致 '+name);
  }
  return {targets:counts,objects:Object.keys(objects).length};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(project(root,process.argv.includes('--build')));
