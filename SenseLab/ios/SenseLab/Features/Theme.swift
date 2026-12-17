import SwiftUI

extension Color {
    static func adaptive(_ hex: Int, _ night: Int) -> Color {
        Color(uiColor: UIColor { style in
            let c = style.userInterfaceStyle == .dark ? night : hex
            return UIColor(red:CGFloat((c >> 16) & 255)/255, green:CGFloat((c >> 8) & 255)/255,
                           blue:CGFloat(c & 255)/255, alpha:1)
        })
    }
    static let paper = adaptive(0xF9F8F0,0x101D1A)
    static let sheet = adaptive(0xFFFEF9,0x192B27)
    static let ink = adaptive(0x183F36,0xECF6EF)
    static let pine = adaptive(0x10614C,0x8BDCBD)
    static let mist = adaptive(0xE2EEE3,0x26453D)
    static let bark = adaptive(0x994522,0xFFB891)
    static let hairline = adaptive(0xD9E3D9,0x345047)
    static let deepPine = Color(red:0.06,green:0.37,blue:0.29)
    static let navyWord = Color(red:0.12,green:0.25,blue:0.40)
}
extension View {
    func panel(_ inset: CGFloat = 16) -> some View {
        self.padding(inset).frame(maxWidth:.infinity,alignment:.leading)
            .background(Color.sheet,in:RoundedRectangle(cornerRadius:18,style:.continuous))
            .overlay(RoundedRectangle(cornerRadius:18,style:.continuous).strokeBorder(Color.hairline,lineWidth:0.75))
    }
    func bookPage() -> some View {
        frame(maxWidth:.infinity,maxHeight:.infinity)
            .background(Color.paper.ignoresSafeArea()).foregroundStyle(Color.ink)
    }
}

struct PineAction: ButtonStyle {
    @Environment(\.isEnabled) var enabled
    var wide = true
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).padding(.horizontal,16).padding(.vertical,12)
            .frame(maxWidth:wide ? .infinity : nil,minHeight:48)
            .foregroundStyle(.white)
            .background(Color.deepPine.opacity(!enabled ? 0.48 : configuration.isPressed ? 0.8 : 1),
                        in:RoundedRectangle(cornerRadius:14,style:.continuous))
    }
}

struct PageTitle: View {
    let title, subtitle: String
    init(_ title: String, _ subtitle: String) { self.title = title; self.subtitle = subtitle }
    var body: some View {
        VStack(alignment:.leading,spacing:6) {
            Text(title).font(.system(.largeTitle,design:.serif,weight:.bold))
            Text(subtitle).font(.subheadline).foregroundStyle(.secondary)
        }.frame(maxWidth:.infinity,alignment:.leading)
    }
}

struct SectionTitle: View {
    let title: String
    var note = ""
    var body: some View {
        HStack(alignment:.firstTextBaseline) {
            Text(title).font(.headline)
            Spacer()
            if !note.isEmpty { Text(note).font(.caption).foregroundStyle(.secondary) }
        }
    }
}

func levelName(_ level: String) -> String {
    ["L1":"简单","L2":"中等","L3":"困难","Q1":"基础","Q2":"进阶","Q3":"干扰"][level] ?? level
}
func roleName(_ role: String) -> String {
    ["start":"语境辨析","contrast":"两义对照","guided":"提示练习","transfer":"换句练习","retry":"到期复习"][role] ?? role
}

struct Landscape: View {
    var body: some View {
        Canvas { context, size in
            context.scaleBy(x:size.width/340,y:size.height/220)
            func polygon(_ color: Color, _ coords: [CGFloat]) {
                var path = Path()
                path.move(to:CGPoint(x:coords[0],y:coords[1]))
                for i in stride(from:2,to:coords.count,by:2) { path.addLine(to:CGPoint(x:coords[i],y:coords[i+1])) }
                path.closeSubpath()
                context.fill(path,with:.color(color))
            }
            func tone(_ hex: Int) -> Color { Color.adaptive(hex,hex) }
            context.fill(Path(ellipseIn:CGRect(x:236,y:32,width:53,height:53)),with:.color(tone(0xF29C68)))
            polygon(tone(0xBCD5C0),[0,170,154,104,197,109,245,77,272,86,313,60,340,74,340,220,0,220])
            polygon(tone(0x77AD99),[46,185,179,124,204,118,235,101,261,116,320,80,340,92,340,220,46,220])
            polygon(tone(0x458574),[129,191,216,157,290,119,340,96,340,200])
            polygon(tone(0xD3E9DC),[0,159,156,149,238,163,340,149,340,220,0,220])
            polygon(tone(0x8BBCAD),[84,220,164,191,240,181,288,184,340,167,340,220])
            let dark = tone(0x24594B)
            polygon(.white,[249,140,225,174,249,174])
            polygon(.white,[254,148,254,173,269,173])
            polygon(dark,[218,176,276,176,265,183,226,183])
            polygon(dark,[210,189,262,189,249,191,207,190])
            for i in 0..<4 {
                let x = CGFloat(294+i*15), y = CGFloat(162-i*11)
                polygon(dark,[x,y,x-7,y+24,x-4,y+24,x-11,y+40,x-6,y+40,x-13,y+55,x+13,y+55,x+7,y+40,x+11,y+40,x+4,y+24,x+7,y+24])
                polygon(dark,[x-2,y+53,x+2,y+53,x+2,220,x-2,220])
            }
            polygon(dark,[264,220,293,205,330,195,340,185,340,220])
            for i in 0..<2 {
                let x = CGFloat(178+i*21), y = CGFloat(44-i*10)
                polygon(dark,[x,y,x+8,y+2,x+16,y-3,x+8,y+5])
            }
        }.background(Color(red:0.90,green:0.94,blue:0.89)).accessibilityHidden(true)
    }
}

struct WordFlow: Layout {
    var gap: CGFloat = 5
    var lineGap: CGFloat = 6
    private func arrange(_ width: CGFloat, _ views: Subviews) -> ([CGPoint],CGFloat) {
        var x: CGFloat = 0, y: CGFloat = 0, height: CGFloat = 0
        var points: [CGPoint] = []
        for item in views {
            let size = item.sizeThatFits(ProposedViewSize(width:width,height:nil))
            if x > 0 && x + size.width > width {
                x = 0
                y += height + lineGap
                height = 0
            }
            points.append(CGPoint(x:x,y:y))
            x += size.width + gap
            height = max(height,size.height)
        }
        return (points,y+height)
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 340
        return CGSize(width:width,height:arrange(width,subviews).1)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let points = arrange(bounds.width,subviews).0
        for (view,p) in zip(subviews,points) {
            view.place(at:CGPoint(x:bounds.minX+p.x,y:bounds.minY+p.y), anchor:.topLeading,
                       proposal:ProposedViewSize(width:bounds.width,height:nil))
        }
    }
}
