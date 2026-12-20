# Run from the repo root: python3 tools/icon.py, then node tools/render.js
import math
S=1024; cx=512; cy=512
def arc_arrow(cx,cy,r,a0d,sweep,sw,color,head=1.0):
    a0=math.radians(a0d); a1=math.radians(a0d+sweep)
    pt=lambda a:(cx+r*math.cos(a),cy+r*math.sin(a))
    p0=pt(a0); p1=pt(a1); large=1 if sweep>180 else 0
    s=f'<path d="M{p0[0]:.1f} {p0[1]:.1f} A{r} {r} 0 {large} 1 {p1[0]:.1f} {p1[1]:.1f}" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round"/>'
    t=(-math.sin(a1),math.cos(a1)); n=(math.cos(a1),math.sin(a1)); hl=sw*1.25*head; hw=sw*1.15*head
    tip=(p1[0]+t[0]*hl,p1[1]+t[1]*hl); b1=(p1[0]+n[0]*hw-t[0]*sw*0.2,p1[1]+n[1]*hw-t[1]*sw*0.2); b2=(p1[0]-n[0]*hw-t[0]*sw*0.2,p1[1]-n[1]*hw-t[1]*sw*0.2)
    s+=f'<path d="M{b1[0]:.1f} {b1[1]:.1f}L{tip[0]:.1f} {tip[1]:.1f}L{b2[0]:.1f} {b2[1]:.1f}Z" fill="{color}" stroke="{color}" stroke-width="{sw*0.35:.0f}" stroke-linejoin="round"/>'
    return s
bars=[0.22,0.45,0.78,1.0,0.62,0.86,0.4,0.2]
bw=30; gap=20; tot=len(bars)*bw+(len(bars)-1)*gap; bx=cx-tot/2; H=250
wave="".join(f'<rect x="{bx+i*(bw+gap):.1f}" y="{cy-b*H/2:.1f}" width="{bw}" height="{b*H:.1f}" rx="{bw/2}" fill="{"#ffffff" if i in (3,) else "#3596FF"}"/>' for i,b in enumerate(bars))
svg=f'''<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 {S} {S}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#262a32"/><stop offset="1" stop-color="#121418"/></linearGradient>
<radialGradient id="glow" cx="0.62" cy="0.36" r="0.6"><stop offset="0" stop-color="#3596FF" stop-opacity="0.28"/><stop offset="1" stop-color="#3596FF" stop-opacity="0"/></radialGradient>
</defs>
<rect width="{S}" height="{S}" fill="url(#bg)"/>
<rect width="{S}" height="{S}" fill="url(#glow)"/>
<circle cx="{cx+70}" cy="{cy-62}" r="352" fill="none" stroke="#3596FF" stroke-width="46"/>
<circle cx="{cx}" cy="{cy}" r="292" fill="#16181d"/>
{arc_arrow(cx,cy,232,-40,300,58,"#ffffff")}
{wave}
</svg>'''
open('icons/icon.svg','w').write(svg)
