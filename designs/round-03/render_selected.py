"""Selected static design: A community structure, C palette and original key visual."""
from pathlib import Path
import json
import hashlib

HERE=Path(__file__).resolve().parent
SOURCE=HERE.parent/'round-02'/'render_designs.py'
core=SOURCE.read_text(encoding='utf-8').split('SPECS=[',1)[0]
# Reuse the verified original-image layout helpers, applying C only to UI surfaces.
colors={
 '#FAF5E9':'#F2F1F8', '#FFFDF7':'#FFFEFC', '#F5F1E8':'#EDEAF3',
 '#F1E8D7':'#EEE8F4', '#EEE8D8':'#EEE6F3', '#F5EEDC':'#EEE9F6',
 '#EEE8DD':'#EEE6F3', '#E8DED0':'#E3DEEA', '#82756A':'#706676'
}
for old,new in colors.items():core=core.replace(old,new)
ns={'__file__':str(SOURCE),'__name__':'design_helpers'}
exec(compile(core,str(SOURCE),'exec'),ns)
Canvas=ns['Canvas'];pet=ns['pet'];avatar=ns['avatar'];post=ns['post'];quick=ns['quick']
header=ns['header'];search=ns['search'];tabs=ns['tabs'];bottom=ns['bottom']
BG='#F2F1F8';PAPER='#FFFEFC';ACCENT='#D8C7EA';ACTIVE='#715A88';MUTED='#706676'

def desktop():
    c=Canvas(1440,1140,BG)
    header(c,ACCENT,PAPER)
    # Same original game key visual as C. No pet or scenery is generated or repainted.
    c.paste('official-018',(32,110,956,310),cover=True,r=20)
    c.box((1012,110,1408,420),PAPER,r=20)
    c.text(1042,146,'和噜咪一起，',32,bold=True)
    c.text(1042,197,'把冒险聊成日常。',32,bold=True)
    c.text(1043,260,'查图鉴 · 交流配队 · 晒家园',16,MUTED)
    c.button(1042,342,336,'分享新发现',ACCENT,h=42,icon='edit')
    # Preserve A's main discussion column and supporting community rail.
    c.box((32,446,988,1110),PAPER,r=20)
    tabs(c,62,470,color=ACTIVE)
    c.pill(766,467,'全部玩法','#EEE6F3',ACTIVE,size=13)
    c.pill(872,467,'版本','#EEE6F3',ACTIVE,size=13)
    post(c,62,532,894,'fire','开荒先养谁？一起聊聊培养顺序','新手攻略','橘子汽水','小火喵、小叶鼠、水母贝贝，你最先培养了谁？欢迎带上自己的阵容聊聊。','fire')
    post(c,62,809,894,'leaf','我的小叶鼠终于有专属花园了','家园分享','风吹过营地','留一块草地，放几盆小花。没有固定答案的布置，也能收获很多快乐。','leaf')
    c.text(1020,466,'先去哪里逛逛？',21,bold=True)
    quick(c,1020,511,388,'噜咪资料','jelly','属性与获取方式','#EAE4F2')
    quick(c,1020,635,388,'阵容交流','shark','思路与替代方案','#E7EAF3')
    c.box((1020,769,1408,1041),PAPER,r=17)
    c.text(1044,792,'一起玩',21,bold=True);c.pill(1300,792,'招募','#EEE6F3',ACTIVE,size=12)
    avatar(c,'capy',1044,841,48)
    c.text(1106,842,'家园互访，来串门呀',17,bold=True)
    c.text(1106,872,'同好交流 · 轻松参与',13,MUTED)
    c.text(1044,914,'看看大家怎样安排噜咪的小家。',15,MUTED)
    c.button(1044,969,340,'查看招募',ACCENT,h=43)
    c.text(1022,1065,'营地公约',14,bold=True)
    c.text(1022,1097,'友善交流，尊重每一种玩法。',14,MUTED)
    return c

def mobile():
    c=Canvas(390,844,BG);header(c,compact=True);search(c,16,98,358)
    c.paste('official-018',(16,156,358,150),cover=True,r=17)
    c.text(20,322,'把冒险聊成日常。',23,bold=True)
    c.button(292,319,82,'发布',ACCENT,h=42)
    for x,t,key,col in [(16,'查噜咪','jelly','#EAE4F2'),(139,'看阵容','shark','#E7EAF3'),(262,'找搭子','capy','#EAE4F2')]:
        c.box((x,364,x+112,438),col,r=12)
        pet(c,key,(x+64,372,37,42));c.text(x+11,412,t,15,bold=True)
    tabs(c,20,456,color=ACTIVE)
    c.box((16,506,374,755),PAPER,r=15)
    avatar(c,'leaf',31,519,28);c.text(70,519,'橘子汽水',13,bold=True);c.text(70,540,'新手攻略',11,MUTED)
    c.text(31,565,'开荒先养谁？',20,bold=True)
    c.text(31,594,'一起聊聊培养顺序',20,bold=True)
    c.wrap(31,631,'小火喵、小叶鼠、水母贝贝，你最先培养了谁？',190,14,MUTED,maxlines=2,lineheight=23)
    pet(c,'fire',(253,576,93,105))
    c.icon(31,727,'chat',17,ACTIVE);c.text(57,725,'参与讨论',13,ACTIVE)
    c.icon(263,727,'save',17,ACTIVE);c.text(288,725,'收藏',13,ACTIVE)
    bottom(c,ACTIVE)
    return c

def main():
    d=desktop();m=mobile()
    d.im.convert('RGB').save(HERE/'selected-web.png')
    m.im.convert('RGB').save(HERE/'selected-mobile.png')
    b=Canvas(2560,1660,'#E7E5EF')
    b.text(48,31,'噜咪营地  选定方向',41,bold=True)
    b.text(48,95,'A 的社区结构  +  C 的官网原画与浅紫配色',21,MUTED)
    b.paste(d.im,(48,155,1810,1433),r=18)
    b.text(1932,153,'手机版',17,MUTED)
    b.paste(m.im,(1932,203,552,1195),r=30)
    b.text(1932,1440,'讨论主栏 · 资料入口 · 搭子招募',16,MUTED)
    b.text(1932,1475,'原始游戏素材，未重绘宠物',15,MUTED)
    b.im.convert('RGB').save(HERE/'selected-design-board.png')
    originals=json.loads((HERE.parent/'round-02/sources/assets-manifest.json').read_text(encoding='utf-8'))
    used={'official-003','official-018','official-048','official-053','official-054','official-055','maosha'}
    checked=[r for r in originals if r['id'] in used]
    unchanged=all(hashlib.sha256((HERE.parent/'round-02'/r['file']).read_bytes()).hexdigest()==r['sha256'] for r in checked)
    print(json.dumps({'outputs':3,'web':[2880,2280],'mobile':[780,1688],'board':[5120,3320],'original_assets_unchanged':unchanged}))

if __name__=='__main__':main()
