# The apps' cuts of the site's typeface: three weights, both alphabets' halves in one file, lines as tall as Android's own font
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import merge
import os,sys
P=sys.argv[1]; OUT=sys.argv[2]; os.makedirs(OUT,exist_ok=True)
for name,w in (('regular',450),('semibold',600),('bold',700)):
    parts=[]
    for n in ('mona-sans-latin','mona-sans-latin-ext'):
        f=TTFont(P+n+'.woff2'); f=instancer.instantiateVariableFont(f,{'wght':w}); f.flavor=None
        for t in ('GSUB',) if n.endswith('ext') else (): 
            if t in f: del f[t]
        for t in ('prep','gasp','STAT','MVAR','HVAR'):
            if t in f: del f[t]
        q=f'part-{name}-{n}.ttf'; f.save(q); parts.append(q)
    m=merge.Merger().merge(parts)
    m['hhea'].ascent=m['OS/2'].sTypoAscender=950; m['hhea'].descent=m['OS/2'].sTypoDescender=-250; m['hhea'].lineGap=m['OS/2'].sTypoLineGap=0
    m['OS/2'].usWinAscent=1050; m['OS/2'].usWinDescent=300; m['OS/2'].usWeightClass=400 if name=='regular' else w
    # the licence keeps the name for the original: a changed copy has its own
    for r in list(m['name'].names):
        if r.nameID in (3,16,17,21,22,25): m['name'].removeNames(nameID=r.nameID)
    style={'regular':'Regular','semibold':'SemiBold','bold':'Bold'}[name]
    for i,v in ((1,'Aurora Text '+style if name=='semibold' else 'Aurora Text'),(2,'Bold' if name=='bold' else 'Regular'),(3,'AuroraText-'+style),(4,'Aurora Text '+style),(6,'AuroraText-'+style)): m['name'].setName(v,i,3,1,0x409); m['name'].removeNames(nameID=i,platformID=1)
    out=os.path.join(OUT,f'aurora_{name}.ttf'); m.save(out); print(out,os.path.getsize(out),len(m.getBestCmap()), m['OS/2'].sCapHeight, m['OS/2'].sxHeight)
