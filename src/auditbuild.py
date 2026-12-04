# build4.py の中の「差し替え」が、いまの画面コードに当たっているかを調べる（当たらない差し替えは黙って何もしないため）。
# 使い方：python3 src/auditbuild.py　→「当たらない 0」なら良い。build4.py を実際に走らせる前後どちらでもよい（docs は書き換えない）
# 何も書き出さない：書き込みは捨てる。
import re, builtins, io, os, sys
os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
code=open('src/build4.py',encoding='utf-8').read()
miss=[]; hits=[0]
def R(s,a,b,*args):
    if isinstance(s,str) and isinstance(a,str):
        if a not in s: miss.append(a[:90].replace('\n','⏎'))
        else: hits[0]+=1
    return s.replace(a,b,*args)
code2,n=re.subn(r'\b([A-Za-z_][A-Za-z_0-9]*)\.replace\(', r'R(\1,', code)
real_open=builtins.open
class Sink(io.StringIO):
    def __enter__(self): return self
    def __exit__(self,*a): return False
def fake_open(path,mode='r',*a,**k):
    if 'w' in mode or 'a' in mode: return Sink()
    return real_open(path,mode,*a,**k)
builtins.open=fake_open
g={'R':R,'__name__':'__main__','__file__':'src/build4.py'}
try:
    exec(compile(code2,'build4_audit','exec'),g)
except SystemExit: pass
except Exception as e:
    print('ERR',type(e).__name__,str(e)[:200])
builtins.open=real_open
print('差し替えの数',n,'当たった',hits[0],'当たらない',len(miss))
for m in miss: print(' ×',m)
