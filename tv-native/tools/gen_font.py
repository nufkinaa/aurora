# Aurora's letters. "Aurora Text" is Mona Sans (npm @fontsource-variable/mona-sans, SIL OFL: its name
# is reserved, so a changed copy carries its own) with one change: figures of equal width keep the
# plain zero. The original swaps in a slashed one, and a small clock looks struck out.
#   python gen_font.py web <the package's files> <repo>/public/fonts       the website's two halves
#   python gen_font.py apps <repo>/public/fonts <repo>/tv-native/android/app/src/main/res/font
#                              three weights, both halves in one file, lines as tall as Android's own
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import merge
import os,sys
KIND,P,OUT=sys.argv[1:4]; P=os.path.join(P,''); os.makedirs(OUT,exist_ok=True)
def plain_zero(f):
    for fr in f['GSUB'].table.FeatureList.FeatureRecord if 'GSUB' in f else ():
        if fr.FeatureTag=='tnum':
            for li in fr.Feature.LookupListIndex:
                for st in f['GSUB'].table.LookupList.Lookup[li].SubTable: getattr(st,'ExtSubTable',st).mapping.pop('zero',None)
if KIND=='web':
    import glob
    for n in ('latin','latin-ext'):
        f=TTFont(glob.glob(os.path.join(P,f'mona-sans-{n}*wght-normal.woff2'))[0] if not os.path.exists(P+f'mona-sans-{n}.woff2') else P+f'mona-sans-{n}.woff2')
        plain_zero(f)
        for r in f['name'].names:
            if r.nameID in (1,3,4,6,16,25): r.string=str(r).replace('Mona Sans','Aurora Text').replace('MonaSans','AuroraText')
        out=os.path.join(OUT,f'aurora-text-{n}.woff2'); f.flavor='woff2'; f.save(out); print(out,os.path.getsize(out),sorted({str(r) for r in f['name'].names if r.nameID in (1,4,6)}))
    sys.exit()
for name,w in (('regular',450),('semibold',600),('bold',700)):
    parts=[]
    for n in ('aurora-text-latin','aurora-text-latin-ext'):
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
