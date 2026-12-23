import re,sys
p='../../src/renderer/styles.css'
s=open(p,encoding='utf-8').read()

# 1) variables : sombre (:root) + clair (body.light), mêmes valeurs que GB SHOP
i=s.index(':root {'); j=s.index('* { box-sizing')
new_vars=''':root {
  --bg: #070708;
  --side: #0b0b0d;
  --panel: #0f0f11;
  --panel-2: #151518;
  --border: #232327;
  --border-2: #3a3a40;
  --text: #f4f4f5;
  --text-2: #b0b0b8;
  --text-3: #8b8b94;
  --accent: #f4f4f5;
  --accent-2: #f4f4f5;
  --on-accent: #0a0a0b;
  --tint: #1c1c20;
  --grad: #f4f4f5;
  --green: #4ade80;
  --cyan: #a1a1aa;
  --purple: #a1a1aa;
  --orange: #fbbf24;
  --red: #f87171;
  --grey: #9ca3af;
  --hover: #141417;
  --shadow: 0 12px 34px rgba(0, 0, 0, .6);
  --radius: 10px;
}
body.light {
  --bg: #f5f6f8;
  --side: #ffffff;
  --panel: #ffffff;
  --panel-2: #f7f8fa;
  --border: #e3e6eb;
  --border-2: #c9cfd8;
  --text: #111827;
  --text-2: #4d5666;
  --text-3: #7a8394;
  --accent: #1e3a6e;
  --accent-2: #1e3a6e;
  --on-accent: #ffffff;
  --tint: #edf1f8;
  --grad: #1e3a6e;
  --green: #067647;
  --cyan: #0f766e;
  --purple: #5b6474;
  --orange: #b54708;
  --red: #c0362c;
  --hover: #f1f3f7;
  --shadow: 0 12px 34px rgba(17, 24, 39, .14);
}

'''
s=s[:i]+new_vars+s[j:]

R=[
 ('.brand-name span { background: var(--grad); -webkit-background-clip: text; color: transparent; }','.brand-name span { color: var(--text-2); font-weight: 600; }'),
 ('background: var(--grad);\n  display: grid; place-items: center; font-weight: 800; font-size: 13px; color: #fff;','background: var(--accent);\n  display: grid; place-items: center; font-weight: 800; font-size: 13px; color: var(--on-accent);'),
 ('.nav-item.active { background: rgba(108, 92, 231, .14); color: var(--text); }','.nav-item.active { background: var(--tint); color: var(--accent); font-weight: 600; }'),
 ('.nav-item.active .ico { color: #8b7cf6; }','.nav-item.active .ico { color: var(--accent); }'),
 ('.nav-item.active .count { background: rgba(108, 92, 231, .3); color: #fff; }','.nav-item.active .count { background: var(--panel); color: var(--accent); }'),
 ('.nav-item .dot.ok { background: var(--green); box-shadow: 0 0 6px var(--green); }','.nav-item .dot.ok { background: var(--green); }'),
 ('.btn.primary { background: var(--grad); border-color: transparent; color: #fff; }','.btn.primary { background: var(--accent); border-color: transparent; color: var(--on-accent); }'),
 ('.btn.open-btn { background: var(--grad); color: #fff;','.btn.open-btn { background: var(--accent); color: var(--on-accent);'),
 ('.live.ok { background: var(--green); box-shadow: 0 0 6px var(--green); }','.live.ok { background: var(--green); }'),
 ('background: rgba(108, 92, 231, .08); border-bottom','background: var(--tint); border-bottom'),
 ('tr.sel td { background: rgba(108, 92, 231, .07); }','tr.sel td { background: var(--tint); }'),
 ('.avatar-src { background: linear-gradient(135deg, #e2b55e, #9b8cff);','.avatar-src { background: var(--tint);'),
 ('color: #1a1626; background: linear-gradient(135deg, #e2b55e, #b9a6ff);','color: var(--accent); background: var(--tint);'),
 ('.seg span.active { background: var(--grad); color: #fff; }','.seg span.active { background: var(--accent); color: var(--on-accent); }'),
 ('.ramb i { display: block; height: 100%; background: var(--grad); }','.ramb i { display: block; height: 100%; background: var(--accent); }'),
 ('box-shadow: 0 12px 34px rgba(0, 0, 0, .45)','box-shadow: var(--shadow)'),
 ('box-shadow: 0 20px 60px rgba(0, 0, 0, .5)','box-shadow: var(--shadow)'),
 ('box-shadow: 0 10px 30px rgba(0, 0, 0, .4)','box-shadow: var(--shadow)'),
]
for a,b in R:
    n=s.count(a)
    if n==0: print('MANQUE:',a[:60]); continue
    s=s.replace(a,b)
open(p,'w',encoding='utf-8').write(s)
print('ok', len(s))
