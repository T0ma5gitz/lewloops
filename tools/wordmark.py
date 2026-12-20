# Run from the repo root: python3 tools/wordmark.py  (needs fonttools)
import math
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
f=TTFont('tools/outfit-800.woff'); gs=f.getGlyphSet(); cmap=f.getBestCmap()
TRACK=-18
x=0; letters=[]; rings=[]
def glyph(ch):
    global x
    g=cmap[ord(ch)]
    pen=SVGPathPen(gs); tp=TransformPen(pen,(1,0,0,-1,x,0)); gs[g].draw(tp)
    letters.append(pen.getCommands()); x+=gs[g].width+TRACK
def ring(arrow):
    global x
    w=582; cx=x+291; cy=-245; sw=112; r=(512-sw)/2
    rings.append((cx,cy,r,sw,arrow)); x+=w+TRACK
for ch in "Lew": glyph(ch)
x+=40
glyph("L"); ring(False); ring(True); glyph("p"); glyph("s")
W=x-TRACK
out=[]
for (cx,cy,r,sw,arrow) in rings:
    if not arrow:
        out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="none" stroke="#3596FF" stroke-width="{sw}"/>')
        # tiny waveform inside the first loop
        bars=[0.35,0.75,1.0,0.6,0.3]
        bw=24; gap=16; tot=len(bars)*bw+(len(bars)-1)*gap; bx=cx-tot/2
        for i,b in enumerate(bars):
            h=b*(r-sw/2-22)*1.8
            out.append(f'<rect x="{bx+i*(bw+gap):.1f}" y="{cy-h/2:.1f}" width="{bw}" height="{h:.1f}" rx="{bw/2}" fill="#3596FF"/>')
    else:
        # loop arrow: arc clockwise from a0 to a1 (screen coords, angles from +x, y down)
        a0=math.radians(-35); a1=math.radians(-35+275)
        def pt(a,rr=r): return (cx+rr*math.cos(a), cy+rr*math.sin(a))
        p0=pt(a0); p1=pt(a1)
        out.append(f'<path d="M{p0[0]:.1f} {p0[1]:.1f} A{r:.1f} {r:.1f} 0 1 1 {p1[0]:.1f} {p1[1]:.1f}" fill="none" stroke="#3596FF" stroke-width="{sw}"/>')
        # arrowhead at p1 pointing along tangent (clockwise direction)
        t=(-math.sin(a1),math.cos(a1)); n=(math.cos(a1),math.sin(a1))
        hl=118; hw=104
        tip=(p1[0]+t[0]*hl, p1[1]+t[1]*hl)
        b1=(p1[0]+n[0]*hw, p1[1]+n[1]*hw); b2=(p1[0]-n[0]*hw, p1[1]-n[1]*hw)
        out.append(f'<path d="M{b1[0]:.1f} {b1[1]:.1f}L{tip[0]:.1f} {tip[1]:.1f}L{b2[0]:.1f} {b2[1]:.1f}Z" fill="#3596FF" stroke="#3596FF" stroke-width="10" stroke-linejoin="round"/>')
top=-760; bottom=230
svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 {top} {W+40} {bottom-top}" role="img" aria-label="LewLoops"><path fill="currentColor" d="{" ".join(letters)}"/>{"".join(out)}</svg>'
open('icons/wordmark.svg','w').write(svg)
print(W, len(svg))
