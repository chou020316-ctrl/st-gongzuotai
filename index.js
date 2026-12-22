// ==========================================================
//  工作台 —— 酒馆扩展（SillyTavern extension）
//  · 角色卡管理、人设管理、世界书管家合成一个面板
//  · 入口：聊天输入框最左边的 ☰ 菜单 →「工作台」（在「管理聊天文件」下面）
//    扩展设置里也有一个「打开工作台」按钮，☰ 菜单被美化挤掉时可以从那里进
//  · 底栏五格：今天 / 挑卡 / 小兔 / 手账 / 整理；人设、世界书、预设、美化在「整理」里；每次打开先看「今天」
//  · 原来脚本版的分区、在追、版本夹、人设归类、世界书方案都照旧读取，不用重新整理
//  · 世界书相关的读写借用酒馆助手（Tavern Helper）的接口，所以酒馆助手要开着
//  · 更新：酒馆 → 扩展 → 管理扩展 → 工作台旁边的更新按钮
// ==========================================================

const MENU_LABEL = '工作台';
const THEME_KEY = 'xf_workbench_theme';

const P = window; // 扩展直接跑在酒馆页面上（脚本版是 window.parent）
const doc = P.document;
const EXT_URL = new URL('.', import.meta.url).href; // 扩展自己的文件夹

// ---------- 酒馆助手的接口 ----------
// 酒馆助手把它的函数都挂在酒馆页面的 window.TavernHelper 上；每次用的时候现取，
// 这样不管两个扩展谁先加载，都能拿到。
const thFn = (n) => {
  const h = P.TavernHelper;
  const f = h && h[n];
  return typeof f === 'function' ? f.bind(h) : null;
};
const hasTH = (n) => !!thFn(n);
const TH = new Proxy({}, {
  get: (_, n) => (...args) => {
    const f = thFn(String(n));
    if (!f) throw new Error(`需要酒馆助手的「${String(n)}」，请确认酒馆助手已经开着并且是新版本`);
    return f(...args);
  },
});

// ---------- 读取酒馆自己的模块 ----------
// 用和酒馆加载时一模一样的地址 import，拿到的就是酒馆正在用的那一份（不会另起一份）。
// · 普通酒馆：页面里有 <script type="module" src="script.js">
// · TT 酒馆（TauriTavern）：页面里只有 init.js，由它 import('./script.js')；
//   安卓上第一次失败时会带 ?tt_retry=… 重试，所以 script.js 本身要用浏览器真正加载过的那个地址
const modCache = {};
function stEntry() {
  const tags = [...doc.querySelectorAll('script[type="module"][src]')];
  const path = (u) => {
    try {
      return new URL(u, doc.baseURI).pathname;
    } catch (e) {
      return '';
    }
  };
  const main = tags.find((t) => path(t.src).endsWith('/script.js'));
  if (main) return { base: main.src, script: main.src };
  const init = tags.find((t) => path(t.src).endsWith('/init.js'));
  if (!init) return null; // 认不出酒馆怎么启动的就不碰，宁可走保底
  const want = new URL('script.js', init.src);
  let script = want.href;
  try {
    const seen = (P.performance?.getEntriesByType?.('resource') || [])
      .map((e) => e.name)
      .filter((n) => {
        try {
          const u = new URL(n);
          return u.origin === want.origin && u.pathname === want.pathname;
        } catch (e) {
          return false;
        }
      });
    // 重试过的话，最后那次才是成功的（失败的那次也可能留下记录，所以不能看见没带参数的就用它）
    const retried = seen.filter((n) => n !== want.href);
    if (retried.length) script = retried[retried.length - 1];
  } catch (e) { /* 读不到加载记录就按默认地址 */ }
  return { base: init.src, script };
}
async function stModule(rel) {
  if (rel in modCache) return modCache[rel];
  modCache[rel] = null;
  try {
    const entry = stEntry();
    if (!entry) return null;
    // 子模块（scripts/…）由 script.js 用相对路径引入，地址里没有参数，直接拼就是同一份
    const url = rel === 'script.js' ? entry.script : new URL(rel, entry.base).href;
    modCache[rel] = await import(url);
  } catch (e) {
    console.warn('[工作台] 读不到酒馆模块', rel, e);
  }
  return modCache[rel];
}

function toast(type, msg) {
  const t = P.toastr || window.toastr;
  if (t && typeof t[type] === 'function') t[type](msg, '工作台');
  else console.log('[工作台]', msg);
}
const errText = (e) => (e && e.message ? e.message : String(e));
const ctx = () => (P.SillyTavern?.getContext?.() || window.SillyTavern?.getContext?.() || {});
const apiUrl = (path) => new URL(path, doc.baseURI).href;
function stHeaders() {
  const c = ctx();
  return typeof c.getRequestHeaders === 'function' ? c.getRequestHeaders() : { 'Content-Type': 'application/json' };
}
const lsGet = (k, d) => {
  try {
    const v = P.localStorage.getItem(k);
    return v == null ? d : JSON.parse(v);
  } catch (e) {
    return d;
  }
};
const lsSet = (k, v) => {
  try {
    P.localStorage.setItem(k, JSON.stringify(v));
  } catch (e) { /* 存不了就算了 */ }
};

// ---------- 这次更新了什么：更新完刷新后弹一次 ----------
const WHATS_NEW = {
  '3.6.1': '修好了拨预设分组时说「找不到柏宝箱的分组开关」，现在不用先打开预设面板也能拨。人设页可以切换按角色分、按名字分；哪些扩展放进收纳箱可以自己勾，在 设置 → 聊天布局 → 扩展收纳箱～',
  '3.6.0': '改正文固定在一个框里啦：连点三下直接停在那一句，改完还在刚才读的地方。点小兔：人设按卡分好，点开能看能改；预设条目直接拨开关。开关都换成了小胶囊，面板跟着手走、往下一拖就收，悬浮小兔可以拖到左边或右边。输入框放大也居中了～',
  '3.5.2': '小兔布局顺手多了：「···」和正文的更多按钮只留图标；扩展菜单里酒馆自带的折成一条；点空白就收起来；正文连点三下直接改，光标落在你点的地方；世界书改完设置回到聊天里那一页。悬浮小兔、快捷键那行怎么放，都能在 设置 → 聊天布局 里选～',
  '3.5.1': '修好了「给灵感」页点什么都没反应的问题，「问小兔」想好以后也会马上显示出来。对不起呀，是之前拆页面时漏了一句～',
  '3.5.0': '小兔布局来啦：设置 → 聊天布局，一点就换。顶栏变简约，楼层按钮放到正文下面，往下读时全屏；点小兔能记一笔、换存档、换人设、换预设、看世界书条目。颜色跟着工作台的皮肤走，酒馆美化先歇着，随时能换回原版～',
  '3.4.6': '卡片档案里点「主世界书」直接就是这本书的条目啦，想换书点一下书名。条目点标题原地展开内容，前面的勾是开关，要改设置点最右边的小图标。附加世界书和人设世界书也一样～',
  '3.4.5': 'iPhone 上选文件的地方都换成手指直接点系统控件：角色卡和人设的换头像、导入皮肤、皮肤图片、自己的音频。美化页那块备用的粘贴框收走啦～',
  '3.4.4': '美化页和挑卡页的 ＋ 换成手指直接点系统的选文件控件；美化页点了 ＋ 下面还会多一块，选文件的窗口没弹出来也能把内容粘贴进去导入～',
  '3.4.3': '卡片档案的「本卡的人设」能直接挂啦：点开那一格，正在用的人设排在最前面，点一下就挂上；想挂别的，在下面打字找；挂着的也能直接拿掉，不用再跑去人设页～',
  '3.4.2': '手账里只打了 1～2 星的卡，抽卡时也会少出现：1 星当不好玩，2 星当一般般，跟在小兔那儿答的一样，过阵子慢慢回来。批量写完玩后感，不用再跟小兔说一遍。两边说得不一样的，听你最近一次说的。修好两处：美化页的 ＋ 点了没反应（现在还能一次选好几个）；小兔房间里的小纸条换了一张，再点小兔又变回第一张～',
  '3.4.1': '你说过一般般或不好玩的卡，抽卡时也会少出现（一般般 4 折、不好玩 1.5 折），之后每过两个月补回差的一半，不会彻底积灰；书房「落灰的书架」和「书架大扫除」也一样。真抽到了，小兔会问要不要再给它一次机会～',
  '3.4.0': '小兔问「玩得怎么样」的时候，选一般般或不好玩，它会多问一句：是不喜欢这几样，还是这张卡差点意思？这张卡的标签变成气泡和卡一起飘着，点不喜欢的那几个（能多选），小兔就只把那几个往里收；直接点「是这张卡差点意思」，就只放低这一张，不连累标签。答过的会写进「小兔的手记」～',
  '3.3.1': '小兔猜口味会跟着时间走啦：很久没聊的卡，比重慢慢变轻，每过两个月减一半（一个月剩七成，半年剩一成多），喜欢的和不喜欢的一样褪；重新聊起来马上回到足分。「关于你」的书架和书房推荐一起变；点到久没碰的那本，小兔会告诉你隔了多久～',
  '3.3.0': '小兔的空间里「关于你」做好啦：小兔把猜你口味的分数摆成两层书架，书越高越合你胃口，点一本，它告诉你为什么；原来那几件小事收进「小兔的手记」。抽卡、问小兔、给灵感各是各的页，两边选的标签也不再混在一起；整理角色卡先进一页目录，一张张分、小兔分类、标签方案、版本归组、写简介和悬念各进各的。手账里存档的玩后感点一下就在原地展开，多于三篇的也能在这儿看全。从整理进批量写玩后感，返回或存好都回到整理～',
  '3.2.0': '新功能「绑定预设」：卡片档案田字格的第三格（换下了聊天世界书）。把这张卡要的条目调好，点「记下现在这套」，预设、每一条的开关、柏宝箱的分组供电就一起记下来；以后进这张卡自动换上，切到没绑的卡再换回平时的样子。预设页里也能直接记给正在聊的卡。之后又动过开关不会偷偷记进去，点「更新」才算；也能直接用存过的方案，或者照抄别的卡～',
  '3.1.0': '里面几页也收拾清爽啦：卡片档案里，主世界书、附加世界书、聊天世界书、本卡的人设排成田字格，点一格就能换，下面是能折叠的开场白（点数字换一条）；存档改成一行一条，点开才有按钮。人设、世界书、预设、美化、全部存档也是一样的样子：世界书平时只写绑在哪，点小链条才铺开开关；预设和世界书条目有改动时，底下才出现「应用」～',
  '3.0.0': '工作台大改版！底栏换成「今天 · 挑卡 · 小兔 · 手账 · 整理」：今天能接着上次的故事聊，也能看小兔的纸条；挑卡上面是抽卡、问小兔、给灵感，下面是封面书架（右边的小图标能筛选、换排序、换回列表、导入）；小兔有自己的位置啦，来信了会亮红点；手账里有陪伴小结和成就；人设、世界书、预设、美化都在整理里。原来的功能一个都没少～',
  '2.15.0': '小纸条丰富多啦：聊得最久的卡、几月几日住进来却还没翻开的、上个月的今天在和谁聊、你写过的玩后感、贴过的生气小兔……十几种轮着来，整句都看得见，右上角能「换一张」，点开是那张卡的封面。批量写存档时，每条都写着标签、进度、停在哪一句，还能「翻一翻」看开头和最后几段，不会想不起来是哪条啦～',
  '2.14.6': '「最后一句读不出来」少多啦：存档列表给的预览只是一小截，截在思维链、状态栏里就空了；现在空了会去读这条存档本身，从最后一条往前找读得出来的正文～',
  '2.14.5': '「停在」那一句不会再读到思维链了：<thinking> 这类整段去掉，正文认准最后一个 </content> 前面的那段（思维链里提到「<content>」几个字也不会认错）；来信最下面是一张存档小卡（名字、楼数、上次聊、停在哪），点一下就回到那条存档～',
  '2.14.4': '进小兔的房间不会「缩一下」了：小纸条固定两行高，存档读完换成真的那句时，整页不再重新排～',
  '2.14.3': '未完的故事一张卡只放一条（贴了「进行中」的优先，其次最近的），不会三条都是同一张卡了；分支、存档点的名字带上编号，不再三条都叫「…· 未命名」；同一张卡 30 天内只来一封信～',
  '2.14.2': '信箱只放最新的三封，右上角「历史来信」里是全部（最多留 40 封）；每封信最下面写着它来自哪张卡的哪个存档～',
  '2.14.1': '实在写不了的卡不会一直浪费额度了：同一张试了两次都没写成，就放进「写不了的」，不再算在「没有简介 / 没有悬念」里；没写成的那块也能「这几张先跳过」。想再试就点「写不了的」单独开始，写成了自动放回去～',
  '2.14.0': '旧日来信开张啦：很久没回去的故事里，那个人会给你写信（满 20 楼、两周没碰的存档，贴了「完结」的不算）。信里只写这条存档真发生过的事，读的是最后 40 楼、剧情进度、你当时的人设和玩后感。默认 3 天来一封，来信时小兔会举着信封；信箱里能「去见他」回到那条存档，也能挡掉不想再收信的线。写信默认用小兔的副 API，「写信的设定」每条能关能改～',
  '2.13.3': '「停在哪」那一句会跳过预设在结尾加的东西了：<我的续写> 这类续写、分支、选项、小剧场整段去掉，「》故事未定《」这种底部标记也不算～',
  '2.13.2': '书房里小兔念书前会说：「小兔今天整理书架，翻到了些有意思的事……」～',
  '2.13.1': '简介能存更长了（最多 300 字，悬念 200 字），在小兔的设定里把字数改长也不会被截断；简介的默认字数也改成了 70～120 字～',
  '2.13.0': '私人书房开张啦：小兔念一句悬念，你点「看看是哪张卡」才翻开封面；四个书架——小兔猜你喜欢、书架最外围、落灰的书架、书架大扫除，换掉的书最近 20 回不再出现。点「去见他」挑走一本，下次进门它会飘在小兔两边，问你玩得怎么样～ 小兔的房间也会自己量高度，一屏装得下，不用再滑了。',
  '2.12.4': '「读什么」只分两种：只读人设（角色设定 + 第一条消息）/ 整张卡（再加全部开场白和世界书）。开场白、设定里整段的 HTML（播放器、小剧场）只发看得见的字，代码不发了；读出来「内容太少」的不当成简介存，算没写成，可以一键换整张卡再试～',
  '2.12.3': '简介悬念页的「读什么」和「世界书」合成一行：整张卡 + 世界书（默认）/ 只读卡 / 只看简介～',
  '2.12.2': '小兔分类和写简介、悬念一直读全文：一次带再多张，每张卡的设定、开场白、世界书也都整段发，不再截短～',
  '2.12.1': '小兔分类和简介悬念多了「每张读：全文 / 按张数缩短」，默认全文：一次带再多张，每张卡的设定、开场白、世界书也都整段发，不再截短～',
  '2.12.0': '整理里多了「简介悬念」：小兔读整张卡，给每张写一句简介和一句「听说有个男人……」那样的悬念（之后私人书房要用）；没写成的可以一张张再试，或者改用简介来写。小兔分类也能顺手写。分类、简介、悬念有了自己的「小兔的设定」，每条能关能改。露骨的词多了「整句去掉」：🔞 条目不用整条扔掉了，只去掉露骨的那几句，人设留着～',
  '2.11.1': '「未完的故事」没有就直说没有，不再拿小兔编的故事充数；「停在哪」会先把状态栏、代码块、折叠块去掉，只留正文那一句～',
  '2.11.0': '小兔房间里的「未完的故事」换成你真的存档啦：贴了「进行中」的排前面，没贴标签的满 30 楼、超过 7 天没碰才算，贴了「完结」的不算。能看到停在哪、多久没回去，点「去见他」直接切进那个存档～',
  '2.10.1': '灵感结果最上面「没选的小兔替你定了」改成一项一行，不再糊成一团啦～',
  '2.10.0': '小兔的空间装修好啦（香菜大王和 g老师一起设计的）：小纸条、私人书房、信箱、未完的故事、关于你，摸摸头、碰碰耳朵、送书签，还能关灯陪小兔睡觉～',
  '2.9.5': '导入时比得更细了：设定一样、但世界书 / 备选开场白 / 作者备注 / 正则更新了的，不会再说「一模一样」，会写清楚哪里不同，可以直接更新原来的卡；新世界书可以另存一本、覆盖原来那本，或者不动～',
  '2.9.4': '「当前」页顶上刷新键旁边多了一只小兔头，点进去是小兔的空间（还在装修～）；樱桃兔皮肤的设置图标换成了蝴蝶结～',
  '2.9.3': '右边的滚动条贴到面板最右边了，不会再缩在里面～',
  '2.9.2': '指定梗打开时，五个分类默认都收着，想看哪类点哪类～',
  '2.9.1': '指定梗可以多选了：点一下选上、再点一下取消，面板不会自己关～',
  '2.9.0': '副 API 设置里多了「小兔的副 API」：可以给问小兔单独设一个更聪明的模型，勾选它用在挑卡、给灵感、分类还是写简介，剧情成就继续用原来那个～',
  '2.8.4': '灵感页的人设小作文挪到开场白后面，改成解释「为什么这样定这一整个人设」～',
  '2.8.3': '开关改叫「用 □ 遮掉再发」，不会再看成打钩的框框啦～',
  '2.8.2': '「遮掉再发 / 原样发」做成了一个胶囊开关（灵感页和小兔分类页都是）～',
  '2.8.1': '灵感页的五排选项折到第二行时，会和第一行对齐，不会跑到最左边了～',
  '2.8.0': '问小兔下面多了「小兔给灵感」：挑一张卡，选和声、旋律、篇幅、节奏、尾声，让小兔谱一曲——推荐人设（带小作文和开场白）、梗、卡里的小彩蛋、AU，还能挑一个人设编曲写故事大纲。世界书条目可以自己勾，小兔的设定也能改～',
  '2.7.6': '抽卡前面的 🎴 换成了简笔画的空心小月亮 ☽～',
  '2.7.5': '手账：心情筛选收进「全部心情 ▾」；列表能按最近游玩 / 评分排、换正序倒序；从列表点进去再回来，停在刚刚那张；还多了「✎ 批量写」，一口气给好多卡或存档打分写感想～',
  '2.7.4': '心情多了一只生气的小兔（玩生气了也能记下来）～',
  '2.7.3': '手账改成一张卡一页：上面是卡的照片、评分和玩后感，下面是最近三条存档的评价，底下「上一张 / 下一张」翻～',
  '2.7.2': '心情换上了兔头小表情～',
  '2.7.1': '心情小标签只留表情、不写字了，一个表情怎么理解随你～',
  '2.7.0': '可以写玩后感啦：档案里的存档点开有「📝 玩后感」，角色卡也能写一篇；打星可以不打，心情小标签能多选也能自己加；卡的分可以自己打，也可以按存档平均（会有半颗星）。写过的都收进 陪伴 → 手账，一页一篇左右翻～',
  '2.6.7': '档案里的「小兔看看」改名「小兔来分类」，一看就知道是干嘛的～',
  '2.6.6': '存档的翻页键挪到最右边，和开场白的翻页键对齐了～',
  '2.6.5': '档案里的存档一页 3 条，像开场白一样左右翻；「小兔看看」点了只是带你去小兔分类、选好这张卡，要你点开始才会发请求；选中的那张分完（应用或跳过）就会自己消失，也可以点 × 拿掉～',
  '2.6.4': '副 API 设置搬到了右上角 ⚙ 设置里（最上面一行就是）；从小兔分类页点「副 API 设置」再返回，会回到小兔分类，不会跑到成就页了～',
  '2.6.3': '世界书页不会每次打开酒馆都把几百张卡读一遍了：读过的卡小兔会记住，下次只读新卡和改过的卡～',
  '2.6.2': '小兔搬进了整个工作台：各页的提示都换成小兔说的，长说明也剪短了；外观里多了三套香菜大王做的简约皮肤：黑樱桃、松间雾、雾蓝～',
  '2.6.1': '「小兔理解成」改成了「小兔猜你」；「当前」页的提示也换成小兔说的了～',
  '2.6.0': '工作台住进了一只小兔！抽卡页先换上了小兔的口吻：「问小兔」帮你挑卡，话也变短了；简约的几套外观用手绘线条小兔，樱桃兔皮肤用自己的小兔图～',
  '2.5.3': '抽卡页顶上分成「🎴 抽卡」「🤖 问 AI」两页，抽到的卡、AI 挑的卡都紧跟在按钮下面；简介里的 {{user}} 会换成你的名字～',
  '2.5.2': '还没开始聊的存档（只有开场白，导入时酒馆自动建的）不再出现在「最近存档」「最近玩过」里了；档案里会写「还没开始聊」，排在后面；「停在」只显示正文的最后一句～',
  '2.5.1': '「最近存档」挪到了「最近聊过」上面，正在用的几样都排在最上面；置顶换了图标：📌 是没钉，📍 是钉住了～',
  '2.5.0': '有存档管理啦：角色卡档案里能看到这张卡的所有存档，起备注名、贴小标签（糖 / 刀 / 完结…也能自己写）、写剧情进度、置顶，一点就切进去；「当前」页有最近存档，点「全部存档」还能跨卡搜。外观里还多了一套简约的「素笺」皮肤，排在第一个～',
  '2.4.1': '角色卡搜索能搜到 AI 简介了（空格隔开几个词，比如「师尊 失忆」，都要搜到才算），只在简介里搜到的卡会露出那句简介；卡多的时候列表先排 60 张，往下滑再接着排，打开更快～',
  '2.4.0': '「问问 AI」有精准模式了：AI 先把你说的话换成标签、缩小卡池，再细看剩下每张卡的设定来挑（2 次请求）；也可以选「直接挑」只用 1 次请求～',
  '2.3.0': '抽卡页可以让 AI 给每张卡写一句简介（一次读一批，存下来一直能用），「问问 AI」挑卡时看的就是简介，不再只靠几十个字了；以后 AI 分类也会顺手写简介～',
  '2.2.2': '问问 AI 不再只带前 300 张了，卡池里的卡全部给它挑（还是一次请求）～',
  '2.2.1': '心愿单拿掉啦，想玩的直接去玩就好～',
  '2.2.0': '抽卡加了「避开」（沾上就不抽）、心愿单（概率 ×5）、今日 UP 题材（×3）、50 抽 SSR 大保底，还能「🤖 问问 AI」：说想玩什么，它从卡池里挑几张；AI 分类和问 AI 发送前会把露骨的字词遮掉，少触发内容审核～',
  '2.1.4': '修了卡里的世界书导好以后点开是空的：那是酒馆记着的旧内容，重进一次就好；以后存的时候会顺手核对，AI 分类也不会再去读还不存在的世界书～',
  '2.1.3': '角色卡自带的世界书现在会自己导进来了：导入新卡时顺手导好、绑上；以前导入、还没有世界书的卡，在世界书「🎴 角色卡」页签里点「全部导入」一次补齐～',
  '2.1.2': '导入时碰到同名但内容不一样的卡，可以选「更新原来的卡」：换成新文件的内容，聊天记录、标签、在追都留着；导入前那一页也只列需要你拿主意的卡了～',
  '2.1.1': '一次导入很多张卡也没问题了：列表上方有进度条（先检查、再一张张导），可以停下，导不进来的会写出是哪个文件、为什么～',
  '2.1.0': '角色卡页多了「抽卡」：稀有度看运气，R 随便一张、SR 吃灰的卡、SSR 吃灰最久或从没聊过的；十连保底一张 SR；卡池可以选全部 / 吃灰池，还能按标签筛～',
  '2.0.5': '角色卡的「标签 ▾」筛选面板也改成一组一行：平时只露出性向 / 规模 / 题材 / 元素，后面跟着这组选中的词，点哪组展开哪组～',
  '2.0.4': 'AI 有一批没分成时不再整轮停下，会接着分后面的，最后告诉你几张没分成、为什么（被内容审核拦下 / 被截断 / 漏掉）；回答被截断时，写完的那几张也能用上～',
  '2.0.3': '去掉了每张建议上的 🔄：想重分就点「跳过」，再按「开始分类」一起读，更省次数～',
  '2.0.2': 'AI 现在按 性向 → 规模 → 题材 → 元素 一组组判断，建议也按这个顺序排；哪一组拿不准就空着，下面用「❓」写出原因～',
  '2.0.1': 'AI 分类会读世界书了：卡的设定很短、开场白只是占位时，摘一段它自带的世界书给 AI 看（也可以选每张都读 / 不读）；每张建议多了 🔄，可以单独重分～',
  '2.0.0': 'AI 分类可以选「每次带几张卡」：4 / 10 / 20 / 50 / 全部一次，按次收费的接口一次多带更省～',
  '1.9.9': 'AI 建议能改了：点建议的词就去掉（带删除线），点「✏️ 改标签」按组加别的词，再点「应用」；AI 分类页顶上也能一键撕掉以前的旧标签～',
  '1.9.8': '「🎴 角色卡」里提醒你删的那条，旁边多了「都留着」，也能展开一本本选「留着 / 删掉」；留着的以后就不再提醒～',
  '1.9.7': '世界书详情页最底下加了「🗑 删除这本世界书」；方案那行的「删除」改叫「删方案」（它只删存下来的开关方案，不删世界书）～',
  '1.9.6': '删角色卡时绑着的世界书会好好跟着删掉了；世界书页里的「删除」「存为方案」在 TT 上也能弹出来了；每本世界书右上角多了 🗑，「🎴 角色卡」里你标的那些可以一键删掉～',
  '1.9.5': '没被认出来的角色卡世界书，在「🏷 贴标签」里点每本最后红色的「这是角色卡」，它就会搬进「🎴 角色卡」页签～',
  '1.9.4': '世界书「🏷 贴标签」时只列你后加的书，角色卡自带的不会混进来～',
  '1.9.3': '世界书也能贴标签了：下面一排页签，角色卡自带的自动归到「🎴 角色卡」，你自己加的按用途分（文风 / 世界观 / 行为矫正 / NSFW，可以改），没贴的在「其他」；点「🏷 贴标签」一本本点就行～',
  '1.9.2': '「整理」里多了「✨ AI 分类」：副 API 只读卡本身的内容（不看你贴过的标签），从你的标签方案里挑词，结果列成清单打勾再贴，覆盖 / 只补充随你选；方案里没有的词单独列成新词建议。世界书列表把「其他世界书」「角色卡的世界书」「人设的世界书」分开了～',
  '1.9.1': '贴标签的面板每组都能收起来了：平时只露出「性向 / 规模 / 题材 / 元素」一行行，后面跟着已经贴上的词，点哪组展开哪组～',
  '1.9.0': '标签换成新的「标签方案」：性向 / 规模 / 题材（大类›小类）/ 元素四组，每组一个颜色；卡片档案点「🏷 贴标签」就能贴，「＋」随手加新词；筛选按组铺开，同组有一个就行、不同组都要有；旧标签可以并进方案或一键清掉，都能撤销～',
  '1.8.5': '角色卡的分区、人设的名字都收进了「▾」里，点开一次看全部，点一下选上、再点一下取消，可以多选；导入角色卡前会先看看酒馆里有没有一模一样的，旁边还多了个「查重」～',
  '1.8.4': '白金钻石框上多了几颗一闪一闪的小星星（g老师画的）；连续聊天那一组成就不再数次数、不挂装饰，想要更厉害就冲上一档～',
  '1.8.3': '50 次的大蝴蝶结换成 g老师画的新版：蝴蝶结更大，飘带短一点，戴在框上更显眼',
  '1.8.2': '达成 50 次的装饰换成了 g老师新画的大蝴蝶结：两条飘带顺着圆框搭在右上角',
  '1.8.1': '白金钻石框上的钻石拿掉了；小王冠挪到框外，底边正好贴着框',
  '1.8.0': '点亮过的成就也会继续记：每次再发生都存进回忆录，详情里能看到「已达成几次」；达成 5 / 20 / 50 次，徽章右上角会斜挂蝴蝶结、小花、小王冠，100 次换成白金钻石框（g老师画的～）。角色页点进去还能看到和他一起点亮的成就',
  '1.7.9': '提示音直接用柏宝箱自带的那几段：默认普通·稀有是果壳铃、史诗·传说是塞尔达·获取，小设置里可以换；工作台自己合成的声音拿掉了。顺手修掉了勾选框上多出来的黑色 √',
  '1.7.8': '提示音可以分开选啦：普通·稀有一个、史诗·传说一个；装了柏宝箱的话，它自带的那几段（果壳铃、塞尔达…）也能直接用，还能选自己的音频。咕噜噜也改成了摇果壳的声音',
  '1.7.7': '提示音默认换成「咕噜噜」：像果壳在桌上滚一小段再停稳。果壳、铃铛也还在，小设置的音色里可以换',
  '1.7.6': '提示音换成了圆滚滚的「果壳」声，原来的铃铛还在，小设置里可以换回来',
  '1.7.5': '修好了已点亮成就的原文会消失的问题：状态栏、变量被别的脚本改动时不再误以为「换了回复」；点亮时的原句还会另外存一份',
  '1.7.4': '点亮成就时会响一声小铃铛啦，稀有度越高越热闹；在 陪伴 → 成就 → 小设置 里能开关、调音量、试听',
  '1.7.3': '日报、月报、年报翻到以前时，右边会出现「今天 / 本月 / 今年」，点一下就回来了',
  '1.7.2': '解锁成就的提醒挪到了顶栏下面靠右，不会再挡住正在滑动的手指啦',
  '1.7.1': '修好了生日选不上的问题；成就墙旁边多了「成就包 ▾」「稀有度 ▾」两个折叠筛选，点开再选，页面清爽多了',
  '1.7.0': '剧情成就开始判定啦：在 陪伴 → 成就 → 小设置 里填好副 API（地址、密钥、模型名，可以先点「测试连接」），聊天时就会读最近几楼正文来点亮剧情成就，累计的会在详情里留下每一次的原文～',
  '1.6.0': '「当前」页最上面多了「陪伴小结」：点进去有日报、月报、年报和成就墙。第一次打开会把以前的聊天记录翻一遍，补算能点亮的成就～',
  '1.5.4': '点 ⤢ 打开大屏时不再自动弹出键盘，想改的时候点一下文字就行',
  '1.5.3': '面板拉高了，基本占满屏幕；「当前」页把正在用的美化挪到最近聊过上面；世界书条目和预设一样：点勾才开关，点条目进详情；详情里的内容可以点 ⤢ 大屏看和改',
  '1.5.2': '「预设」页点条目名字就能看详情：内容、角色、位置、深度都能直接改；占位条目会告诉你它是干什么的',
  '1.5.1': '修好 TT 酒馆里「预设」页读不到预设的问题；TT 里卡片档案改世界书、人设这些也改走酒馆自己的接口，更稳',
  '1.5.0': '新增「预设」页签：切换预设、按柏宝箱分组开关条目、开关方案、删除预设；角色卡（连聊天记录和没人用的主世界书）、人设、美化都能在工作台里删；右上角改成「外观」设置，皮肤用海报当预览图挑，「当前」页不再放大横幅',
  '1.4.0': '樱桃兔三套皮肤（野餐手帐、草莓甜品屋、星夜书房）直接内置了：在「美化」页或者右上角切换就能用，不用再导入，以后也会跟着一起更新',
  '1.3.0': '皮肤更稳了：每一页的标题行、「当前」页的每一块都有固定的名字，皮肤不会在世界书分类页、条目详情页走样；新增「空状态插图」位置；重新导入同名皮肤时可以直接覆盖',
  '1.2.0': '角色卡页能直接「＋ 导入角色卡」，导完新卡排在最上面；「美化」页新增工作台皮肤：颜色、背景图、首页横幅、标题小图、页签图标都能自己换，☀ 按钮也能切到皮肤',
  '1.1.0': '右上角 🔄 一键更新，更新完自动刷新；角色卡能按「最近添加」排，同一天加的卡分在一段；新增「美化」页签，在工作台里就能换美化、导入美化',
};

// ---------- 更新：右上角 🔄 ----------
// 用的是酒馆自己「管理扩展」里那个更新按钮背后的接口（git 拉取），更新完刷新页面
const EXT_NAME = (() => {
  try {
    return decodeURIComponent(new URL('.', import.meta.url).pathname.split('/').filter(Boolean).pop()) || 'st-gongzuotai';
  } catch (e) {
    return 'st-gongzuotai';
  }
})();
const CHECK_EVERY = 30 * 60 * 1000; // 打开工作台时，离上次检查超过半小时才再查
const Upd = { state: 'idle', checkedAt: 0, version: '', err: '', busy: null };
const UPD_TITLE = {
  idle: '检查更新', checking: '正在检查更新…', latest: '已经是最新版', available: '有新版本，点一下更新',
  updating: '正在更新…', reload: '已经更新过了，点一下刷新酒馆', error: '检查更新失败，点一下重试', nogit: '这份工作台不是用 git 装的',
};
async function extIsGlobal() {
  try {
    const m = await stModule('scripts/extensions.js');
    const types = m?.extensionTypes || {};
    const id = Object.keys(types).find((k) => k === `third-party/${EXT_NAME}` || (k.startsWith('third-party') && k.endsWith(EXT_NAME)));
    return types[id] === 'global';
  } catch (e) {
    return false;
  }
}
async function extPost(path) {
  const res = await P.fetch(apiUrl(path), {
    method: 'POST', headers: stHeaders(),
    body: JSON.stringify({ extensionName: EXT_NAME, global: await extIsGlobal() }),
  });
  if (!res.ok) throw new Error((await res.text().catch(() => '')) || `酒馆返回 ${res.status}`);
  return res.json();
}
async function diskVersion() {
  try {
    const res = await P.fetch(new URL('manifest.json', EXT_URL), { cache: 'no-cache' });
    return res.ok ? String((await res.json()).version || '') : '';
  } catch (e) {
    return '';
  }
}
function paintUpdate() {
  const s = Upd.state;
  const dot = s === 'available' || s === 'reload';
  const spin = s === 'checking' || s === 'updating';
  doc.querySelectorAll('.xfw-upd').forEach((b) => {
    b.title = UPD_TITLE[s] || '检查更新';
    b.querySelector('i')?.classList.toggle('fa-spin', spin);
    b.querySelector('.xfw-dot')?.classList.toggle('on', dot);
  });
  doc.querySelectorAll('.xfw-menu-ext .xfw-dot').forEach((d) => d.classList.toggle('on', dot));
  const line = doc.querySelector('.xfw-ext-settings .xfw-ext-upd');
  if (line) {
    line.textContent = {
      idle: '还没检查更新', checking: '正在检查更新…', latest: `已经是最新版 v${Upd.version}`, available: '● 有新版本，点「检查更新」就会更新并刷新',
      updating: '正在更新…', reload: '● 已经更新过了，刷新一下酒馆就能用上', error: '检查更新失败：' + Upd.err, nogit: '这份工作台不是用 git 装的，没法在这里更新',
    }[s] || '';
    line.classList.toggle('xfw-hot', dot);
  }
}
// 只检查，不更新
function checkUpdate() {
  if (Upd.busy) return Upd.busy;
  Upd.state = 'checking';
  paintUpdate();
  Upd.busy = (async () => {
    try {
      const d = await extPost('api/extensions/version');
      const onDisk = await diskVersion();
      if (!d.currentCommitHash && !d.remoteUrl) Upd.state = 'nogit';
      else if (!d.isUpToDate) Upd.state = 'available';
      else if (onDisk && Upd.version && onDisk !== Upd.version) Upd.state = 'reload'; // 在「管理扩展」里更新过但还没刷新
      else Upd.state = 'latest';
    } catch (e) {
      Upd.state = 'error';
      Upd.err = errText(e);
      console.warn('[工作台] 检查更新失败', e);
    } finally {
      Upd.checkedAt = Date.now(); // 失败了也等半小时再自动查，免得每次打开都转圈
      Upd.busy = null;
      paintUpdate();
    }
    return Upd.state;
  })();
  return Upd.busy;
}
function reloadSoon(msg) {
  toast('success', msg);
  setTimeout(() => P.location.reload(), 1200);
}
// 点 🔄：没查过就先查；有新版本就更新，更新完自动刷新
async function onUpdateClick() {
  if (Upd.state === 'updating' || Upd.state === 'checking') return;
  if (Upd.state !== 'available' && Upd.state !== 'reload') await checkUpdate();
  if (Upd.state === 'reload') return reloadSoon('马上刷新酒馆…');
  if (Upd.state === 'latest') return toast('success', `已经是最新版 v${Upd.version} ✓`);
  if (Upd.state === 'error') return toast('error', '检查更新失败：' + Upd.err);
  if (Upd.state === 'nogit') return toast('warning', '这份工作台不是用 git 装的，没法在这里更新：在 扩展 → 安装扩展 里填仓库地址重新装一次就好');
  if (Upd.state !== 'available') return;
  Upd.state = 'updating';
  paintUpdate();
  try {
    const d = await extPost('api/extensions/update');
    reloadSoon(d.isUpToDate ? '已经是最新的了，刷新一下酒馆…' : `更新好了（${d.shortCommitHash || '新版本'}），马上刷新酒馆…`);
  } catch (e) {
    Upd.state = 'error';
    Upd.err = errText(e);
    paintUpdate();
    toast('error', '更新失败：' + Upd.err);
  }
}
function updateButton() {
  const b = btn('', onUpdateClick, { padding: '4px 8px', minWidth: '34px', boxSizing: 'border-box', textAlign: 'center', position: 'relative' });
  b.classList.add('xfw-upd');
  b.append(el('i', { className: 'fa-solid fa-arrows-rotate' }), el('span', { className: 'xfw-dot' }));
  return b;
}

// ---------- 配色：☀ 红白黑 / ☾ 夜间 / ★ 跟随酒馆美化 ----------
const THEMES = {
  day: {
    '--SmartThemeBlurTintColor': '#ffffff', '--SmartThemeBodyColor': '#1a1a1a',
    '--SmartThemeBorderColor': '#e4e4e4', '--SmartThemeQuoteColor': '#d6282f',
    '--wbm-on-accent': '#ffffff', '--wbm-btn': '#f3f3f3', '--wbm-input': '#ffffff', '--xfw-soft': '#fafafa',
  },
  night: {
    '--SmartThemeBlurTintColor': '#141414', '--SmartThemeBodyColor': '#f2f2f2',
    '--SmartThemeBorderColor': '#2f2f2f', '--SmartThemeQuoteColor': '#ff4b4b',
    '--wbm-on-accent': '#ffffff', '--wbm-btn': '#222222', '--wbm-input': '#0c0c0c', '--xfw-soft': '#1b1b1b',
  },
};
const THEME_VARS = ['--SmartThemeBlurTintColor', '--SmartThemeBodyColor', '--SmartThemeBorderColor',
  '--SmartThemeQuoteColor', '--SmartThemeBlurStrength', '--wbm-on-accent', '--wbm-btn', '--wbm-input', '--xfw-soft',
  '--xfw-veil', '--xfw-radius'];
const THEME_ICON = { sync: '★', day: '☀︎', night: '☾' };
const THEME_NAME = { sync: '跟随酒馆美化', day: '红白黑', night: '夜间模式' };
const SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

// ==========================================================
//  手感：按下微微缩、松手弹回；选中的胶囊滑过去；内容一点点展开。全工作台和小兔布局共用
//  只动 scale / transform / height，不改谁的样式，所以皮肤里写的样子不受影响；系统里开了「减弱动态效果」就都不动
// ==========================================================
const Feel = (() => {
  const calm = () => !!P.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // 弹簧曲线（阻尼 0.72）写成 CSS 的 linear()；太老的系统退回一条差不多的贝塞尔
  const curve = (z, w) => {
    const wd = w * Math.sqrt(1 - z * z);
    const pts = Array.from({ length: 33 }, (_, i) => { const t = i / 32; return i === 32 ? 1 : 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t)); });
    return `linear(${pts.map((x) => x.toFixed(4)).join(', ')})`;
  };
  const okLinear = !!P.CSS?.supports?.('animation-timing-function', 'linear(0, 1)');
  const spring = okLinear ? curve(0.72, 9) : 'cubic-bezier(0.2, 1.25, 0.35, 1)';
  const smooth = 'cubic-bezier(0.32, 0.72, 0, 1)';
  const play = (node, frames, ms, easing = spring, more = {}) => {
    if (!node?.animate || calm()) return null;
    try {
      return node.animate(frames, { duration: ms, easing, ...more });
    } catch (e) {
      return null;
    }
  };
  // 高度变了：从原来的高度慢慢过去
  const grow = (node, change, ms = 340) => {
    const a = node.offsetHeight;
    change();
    const b = node.offsetHeight;
    if (Math.abs(a - b) < 2 || !a) return;
    play(node, [{ height: a + 'px', overflow: 'hidden' }, { height: b + 'px', overflow: 'hidden' }], ms, smooth);
  };
  // 轻轻震一下。iPhone 的网页没有震动接口，借系统开关控件自带的那一下（系统不给就当没这回事）
  let buzzer = null;
  const tick = () => {
    if (lsGet('xfw_buzz', true) === false) return;
    try {
      if (!ON_IOS) return void P.navigator.vibrate?.(8);
      if (!buzzer) {
        const i = el('input', { type: 'checkbox', tabIndex: -1 });
        i.setAttribute('switch', '');
        buzzer = el('label', { style: { display: 'none' } }, [i]);
        buzzer.setAttribute('aria-hidden', 'true');
        buzzer.addEventListener('click', (ev) => ev.stopPropagation());
        doc.head.append(buzzer);
      }
      buzzer.click();
    } catch (e) { /* 没有就没有 */ }
  };
  // 按下：找到手指底下能点的那一块，缩一点点；大的缩得少、小的缩得多，看着是一样的幅度
  const HOME = '#xfw-root, #xfs-bar, #xfs-more, #xfs-fab, #xfs-dim, html[data-xfs] #form_sheld, html[data-xfs] #chat .mes_buttons, html[data-xfs] #options, html[data-xfs] #extensionsMenu';
  const tappable = (t) => {
    if (!t?.closest || t.closest('textarea, select, input:not([type="checkbox"]), .xfw-entrytick')) return null;
    const home = t.closest(HOME);
    if (!home) return null;
    for (let n = t, i = 0; n && n !== home.parentElement && i < 7; n = n.parentElement, i++) {
      const cs = P.getComputedStyle(n);
      if (cs.cursor === 'pointer' && cs.display !== 'inline' && cs.display !== 'contents') {
        // cursor 会往下传：一直走到最外面那个还是 pointer 的
        let top = n;
        while (top.parentElement && top !== home && P.getComputedStyle(top.parentElement).cursor === 'pointer' && top.parentElement !== home.parentElement) top = top.parentElement;
        return top;
      }
    }
    return null;
  };
  let held = null;
  const press = (ev) => {
    if (ev.button || calm()) return;
    const n = tappable(ev.target);
    if (!n) return;
    const r = n.getBoundingClientRect();
    if (r.width < 8 || r.height > P.innerHeight * 0.6) return;
    const k = 1 - Math.min(0.12, Math.max(0.014, 8 / r.width));
    const h = (held = { n, k, a: null, t: Date.now() });
    h.wait = setTimeout(() => { h.a = play(n, [{ scale: 1, opacity: P.getComputedStyle(n).opacity }, { scale: k, opacity: P.getComputedStyle(n).opacity * 0.82 }], 110, 'ease-out', { fill: 'forwards' }); }, ev.pointerType === 'touch' ? 45 : 0);
  };
  const release = (ev) => {
    const h = held;
    held = null;
    if (!h) return;
    clearTimeout(h.wait);
    if (ev.type === 'pointercancel' && !h.a) return; // 是在滑动，不是在按
    const { n, k } = h;
    if (!n.isConnected) return;
    const o = P.getComputedStyle(n).opacity;
    h.a?.cancel();
    play(n, [{ scale: k, opacity: o }, { scale: 1 }], 480);
  };
  const init = () => {
    P.addEventListener('pointerdown', press, { capture: true, passive: true });
    for (const t of ['pointerup', 'pointercancel']) P.addEventListener(t, release, { capture: true, passive: true });
  };
  // 胶囊分段：点了以后这一块多半会整个重画，所以记下原来那格在哪，新画出来的从那儿滑过去
  let from = null;
  const seg = (node, sig) => {
    node.addEventListener('click', (ev) => {
      const now = node.querySelector(':scope > .on');
      if (!now || !ev.target.closest('.xfw-segitem') || ev.target.closest('.on')) return;
      from = { sig, x: now.getBoundingClientRect().left - node.getBoundingClientRect().left, w: now.offsetWidth, t: Date.now() };
      tick();
    }, true);
    if (!from || from.sig !== sig || Date.now() - from.t > 700 || calm()) return node;
    const was = from;
    from = null;
    P.requestAnimationFrame(() => {
      const now = node.querySelector(':scope > .on');
      if (!now || !node.isConnected || !now.offsetWidth) return;
      const cs = P.getComputedStyle(now);
      const fixed = P.getComputedStyle(node).position === 'static';
      if (fixed) node.style.position = 'relative';
      const pill = el('i', { style: { position: 'absolute', zIndex: '0', left: now.offsetLeft + 'px', top: now.offsetTop + 'px', width: now.offsetWidth + 'px', height: now.offsetHeight + 'px', background: cs.background, borderRadius: cs.borderRadius, boxShadow: cs.boxShadow, pointerEvents: 'none' } });
      const keep = { bg: now.style.background, pos: fixed ? '' : node.style.position, npos: now.style.position, nz: now.style.zIndex };
      Object.assign(now.style, { position: 'relative', zIndex: '1' });
      now.style.setProperty('background', 'transparent', 'important');
      node.prepend(pill);
      const done = () => {
        pill.remove();
        now.style.removeProperty('background');
        now.style.background = keep.bg;
        Object.assign(now.style, { position: keep.npos, zIndex: keep.nz });
        node.style.position = keep.pos;
      };
      const a = play(pill, [{ transform: `translateX(${was.x - (now.getBoundingClientRect().left - node.getBoundingClientRect().left)}px)`, width: was.w + 'px' }, { transform: 'none', width: now.offsetWidth + 'px' }], 460);
      if (a) a.finished.then(done, done);
      else done();
    });
    return node;
  };
  return { spring, smooth, play, grow, tick, init, seg, calm };
})();
// 日间 / 夜间时盖过美化主题给按钮、输入框加的样式（用 id 提高优先级，美化主题里带 id 的规则也压得住）
const FIXED = ['day', 'night', 'skin'].map((m) => `#xfw-root[data-wbm-theme="${m}"]`);
const sel = (tail) => FIXED.map((r) => `${r} ${tail}`).join(', ');
const THEME_CSS = `
${sel('.menu_button')} { background: var(--wbm-btn) !important; color: var(--SmartThemeBodyColor) !important;
  border: 1px solid var(--SmartThemeBorderColor) !important; border-radius: 8px !important; box-shadow: none !important;
  outline: none !important; text-shadow: none !important; filter: none !important; opacity: 1 !important; }
${sel('.text_pole')} { background: var(--wbm-input) !important; color: var(--SmartThemeBodyColor) !important;
  border: 1px solid var(--SmartThemeBorderColor) !important; border-radius: 8px !important; box-shadow: none !important;
  outline: none !important; text-shadow: none !important; font-family: inherit !important; }
${sel('option')} { background: var(--wbm-input) !important; color: var(--SmartThemeBodyColor) !important; }
${sel('::placeholder')} { color: var(--SmartThemeBodyColor) !important; opacity: 0.4 !important; }
${sel('input[type=checkbox]')} { -webkit-appearance: auto !important; appearance: auto !important; background: none !important;
  border: none !important; box-shadow: none !important; outline: none !important; accent-color: var(--SmartThemeQuoteColor); }
${sel('input[type=checkbox]::before')} { content: none !important; display: none !important; }
${sel('input[type=checkbox]::after')} { content: none !important; display: none !important; }
${sel('.wbm-card')} { backdrop-filter: none !important; text-shadow: none !important; }
${sel('*')} { text-shadow: none !important; }
.wbm-root .pm-row:active { opacity: 0.7; }
.wbm-root .pm-chips::-webkit-scrollbar { display: none; }
.wbm-root .xfw-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 14px 14px 8px; }
#xfw-root .wbm-card .xfw-stage .xfw-scroll { margin-right: calc(-1 * var(--xfw-padr, 14px)) !important; padding-right: var(--xfw-padr, 14px) !important; box-sizing: border-box; }
.wbm-root .xfw-pane { flex: 1; min-height: 0; flex-direction: column; gap: 8px; }
.wbm-root .xfw-tabs { display: flex; flex-shrink: 0; border-top: 1px solid var(--SmartThemeBorderColor, #555); padding: 2px 6px 4px; }
.wbm-root .xfw-tab { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 8px 0 4px;
  position: relative; cursor: pointer; user-select: none; font-size: 0.72em; opacity: 0.45; -webkit-tap-highlight-color: transparent; }
.wbm-root .xfw-tab i { font-size: 1.45em; }
.wbm-root .xfw-tab.on { opacity: 1; color: var(--SmartThemeQuoteColor, #d6282f); font-weight: bold; }
.wbm-root .xfw-tab.on::before { content: ""; position: absolute; top: -3px; left: 50%; width: 22px; height: 3px; margin-left: -11px;
  border-radius: 0 0 3px 3px; background: var(--SmartThemeQuoteColor, #d6282f); }
.wbm-root .xfw-block { display: flex; flex-direction: column; gap: 6px; }
.wbm-root .xfw-laybox { border: 1px solid var(--SmartThemeBorderColor); border-radius: calc(var(--xfw-radius, 8px) + 4px); background: var(--xfw-soft, transparent); padding: 2px 13px; flex-shrink: 0; }
.wbm-root .xfw-layrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 54px; }
.wbm-root .xfw-foldrow { display: flex; align-items: center; gap: 12px; min-height: 50px; margin: 0; padding: 0 2px; cursor: pointer; border-top: 1px solid var(--SmartThemeBorderColor); font-size: 0.95em; }
.wbm-root .xfw-foldrow > span:nth-child(2) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .wbm-root .xfw-foldrow > small { opacity: 0.5; flex: none; } .wbm-root .xfw-foldrow > input { flex: none; margin: 0; }
.wbm-root .xfw-foldico { width: 22px; height: 22px; flex: none; display: flex; align-items: center; justify-content: center; overflow: hidden; opacity: 0.75; font-size: 16px; } .wbm-root .xfw-foldico > * { max-width: 22px; max-height: 22px; margin: 0 !important; padding: 0 !important; background-color: transparent !important; border: 0 !important; }
.wbm-root .xfw-layrow + .xfw-layrow { border-top: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-layrow > span { font-size: 0.92em; flex-shrink: 0; }
.wbm-root .xfw-laystep { display: flex; align-items: center; gap: 4px; }
.wbm-root .xfw-laystep > span { width: 38px; height: 34px; display: flex; align-items: center; justify-content: center; border: 1px solid var(--SmartThemeBorderColor); border-radius: 999px; cursor: pointer; user-select: none; -webkit-user-select: none; }
.wbm-root .xfw-laystep > b { min-width: 42px; text-align: center; font-weight: 600; font-size: 0.95em; }
.wbm-root .xfw-label { font-size: 0.78em; opacity: 0.55; letter-spacing: 1px; padding: 0 2px; }
.wbm-root .xfw-boxrow { display: flex; align-items: center; gap: 10px; padding: 10px; border-radius: 12px; cursor: pointer;
  background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor, #555); }
.wbm-root .xfw-boxrow:active { opacity: 0.7; }
.wbm-root .xfw-go { font-size: 0.8em; opacity: 0.55; flex-shrink: 0; white-space: nowrap; }
.wbm-root .xfw-role { font-size: 0.7em; padding: 0 6px; border-radius: 999px; white-space: nowrap; flex-shrink: 0;
  border: 1px solid var(--SmartThemeQuoteColor, #d6282f); color: var(--SmartThemeQuoteColor, #d6282f); }
.wbm-root .xfw-upd { overflow: visible !important; }
.wbm-root .xfw-upd .xfw-dot { display: none; }
.wbm-root .xfw-upd .xfw-dot.on { display: block; position: absolute; top: -4px; right: -4px; width: 10px; height: 10px; border-radius: 50%;
  background: var(--SmartThemeQuoteColor, #d6282f); border: 2px solid var(--SmartThemeBlurTintColor, #fff); box-sizing: border-box; }
.wbm-root .xfw-day { font-size: 0.78em; opacity: 0.6; padding: 12px 2px 4px; font-weight: bold; display: flex; gap: 6px; align-items: baseline; }
.wbm-root .xfw-day b { color: var(--SmartThemeQuoteColor, #d6282f); }
/* 皮肤：圆角、线条、图片素材 */
#xfw-root[data-wbm-theme="skin"] .wbm-card { border: 1.5px solid var(--SmartThemeBorderColor) !important; border-radius: calc(var(--xfw-radius) + 6px) !important; }
${sel('.menu_button')}, ${sel('.text_pole')} { border-radius: var(--xfw-radius, 8px) !important; }
#xfw-root[data-wbm-theme="skin"] .menu_button, #xfw-root[data-wbm-theme="skin"] .text_pole { border-width: 1.5px !important; }
#xfw-root[data-wbm-theme="skin"] .xfw-boxrow { border-width: 1.5px; border-radius: calc(var(--xfw-radius) + 2px); }
#xfw-root[data-skin-imgs~="bg"] .wbm-card { background: linear-gradient(var(--xfw-veil), var(--xfw-veil)), var(--xfw-img-bg) center / cover no-repeat, var(--SmartThemeBlurTintColor) !important; }
.wbm-root .xfw-titleimg { display: none; width: 1.8em; height: 1.8em; flex-shrink: 0; background: center / contain no-repeat; }
#xfw-root[data-skin-imgs~="title"] .xfw-titleimg { display: block; background-image: var(--xfw-img-title); }
.wbm-root .xfw-bun { display: inline-block; width: 1.3em; height: 1.3em; vertical-align: -0.3em; margin-right: 0.3em; flex-shrink: 0;
  background-color: currentColor; -webkit-mask: url("${new URL('assets/bunny-line.png', EXT_URL).href}") center / contain no-repeat;
  mask: url("${new URL('assets/bunny-line.png', EXT_URL).href}") center / contain no-repeat; }
#xfw-root[data-skin-imgs~="mascot"] .xfw-bun { background: var(--xfw-img-mascot) center / contain no-repeat; -webkit-mask: none; mask: none; }
.wbm-root .xfw-moon { display: inline-block; width: 1.15em; height: 1.15em; vertical-align: -0.2em; margin-right: 0.3em; flex-shrink: 0;
  background-color: currentColor; -webkit-mask: url("${new URL('assets/moon-line.png', EXT_URL).href}") center / contain no-repeat;
  mask: url("${new URL('assets/moon-line.png', EXT_URL).href}") center / contain no-repeat; }
.wbm-root .xfw-say { line-height: 1.55; }
.wbm-root .xfw-bunhead { display: inline-block; width: 1.35em; height: 1.35em; vertical-align: middle; flex-shrink: 0;
  background-color: currentColor; -webkit-mask: url("${new URL('assets/bunny-head-line.png', EXT_URL).href}") center / contain no-repeat;
  mask: url("${new URL('assets/bunny-head-line.png', EXT_URL).href}") center / contain no-repeat; }
#xfw-root[data-skin-imgs~="mascot"] .xfw-bunnav .xfw-bunhead, #xfw-root[data-skin-imgs~="mascot"] .xfw-pick .xfw-bunhead { background: var(--xfw-img-mascot) center / contain no-repeat; -webkit-mask: none; mask: none; }
.wbm-root .xfw-banner { display: none; }
#xfw-root[data-skin-imgs~="banner"] .xfw-banner { display: block; width: 100%; aspect-ratio: 5 / 2; max-height: 150px; flex-shrink: 0;
  background: var(--xfw-img-banner) center / contain no-repeat; }
.wbm-root .xfw-tabimg { display: none; width: 1.95em; height: 1.95em; background: center / contain no-repeat; }
#xfw-root[data-skin-imgs~="empty"] .xfw-empty { text-align: center; }
#xfw-root[data-skin-imgs~="empty"] .xfw-empty::before { content: ""; display: block; width: 130px; height: 104px; max-width: 60%; margin: 10px auto 6px;
  background: var(--xfw-img-empty) center / contain no-repeat; }
#xfw-root[data-skin-imgs~="empty"] .xfw-now .xfw-empty::before { width: 84px; height: 68px; margin-top: 2px; }
${[['now', 'tab_now'], ['cards', 'tab_cards'], ['diary', 'tab_books'], ['tidy', 'tab_presets']].map(([k, im]) => `#xfw-root[data-skin-imgs~="${im}"] .xfw-tab[data-k="${k}"] i { display: none; }
#xfw-root[data-skin-imgs~="${im}"] .xfw-tab[data-k="${k}"] .xfw-tabimg { display: block; background-image: var(--xfw-img-${im}); }`).join('\n')}
${['cards', 'personas', 'books', 'presets', 'looks'].map((k) => `#xfw-root[data-skin-imgs~="tab_${k}"] .xfw-tile[data-k="${k}"] .xfw-ico { display: none; }
#xfw-root[data-skin-imgs~="tab_${k}"] .xfw-tile[data-k="${k}"] .xfw-tabimg { display: block; width: 1.75em; height: 1.75em; background-image: var(--xfw-img-tab_${k}); }`).join('\n')}
.wbm-root .xfw-ico { display: inline-flex; width: 1.25em; height: 1.25em; flex-shrink: 0; font-style: normal; }
.wbm-root .xfw-ico svg { width: 100%; height: 100%; display: block; }
.wbm-root .xfw-tab .xfw-ico { font-size: 1.55em; }
#xfw-root .wbm-card .xfw-tabs .xfw-tab[data-k="house"] { opacity: 1; padding: 0; justify-content: flex-start; background: none !important; border-color: transparent !important; box-shadow: none !important; }
.wbm-root .xfw-tab[data-k="house"]::before { content: none !important; }
.wbm-root .xfw-tab[data-k="house"] .xfw-bunnav { width: 52px; height: 52px; margin-top: -14px; border-radius: 50%; box-sizing: border-box; display: flex; align-items: center;
  justify-content: center; position: relative; background: var(--SmartThemeBlurTintColor, #fff); border: 1px solid var(--SmartThemeBorderColor, #ccc); color: var(--SmartThemeBodyColor); }
.wbm-root .xfw-tab[data-k="house"].on .xfw-bunnav { border-color: var(--SmartThemeQuoteColor); box-shadow: 0 0 0 1px var(--SmartThemeQuoteColor); }
.wbm-root .xfw-bunnav .xfw-bunhead { width: 33px; height: 33px; }
.wbm-root .xfw-bunnav .xfw-dot { display: none; position: absolute; top: 2px; right: 2px; width: 10px; height: 10px; border-radius: 50%; background: #d6282f; border: 2px solid var(--SmartThemeBlurTintColor, #fff); }
.wbm-root .xfw-bunnav .xfw-dot.on { display: block; }
/* 封面：3:4，图没到之前先放名字的第一个字 */
.wbm-root .xfw-cov { position: relative; overflow: hidden; flex-shrink: 0; aspect-ratio: 3 / 4; border-radius: var(--xfw-radius, 8px); display: flex; align-items: center; justify-content: center;
  background: rgba(127, 127, 127, 0.14); }
.wbm-root .xfw-covchar { font-size: 1.4em; opacity: 0.4; }
.wbm-root .xfw-cov > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center top; display: block; }
/* 书架 */
.wbm-root .xfw-shelf { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px 10px; padding: 5px 3px 14px; margin: 0 -3px; }
.wbm-root .xfw-shelf .xfw-day, .wbm-root .xfw-shelf .xfw-empty, .wbm-root .xfw-shelf .pm-more, .wbm-root .xfw-shelf .xfw-crumb { grid-column: 1 / -1; }
.wbm-root .xfw-shelf .xfw-day { padding: 6px 2px 0; }
#xfw-root .wbm-card .xfw-shelfbox { padding-left: 5px; margin-left: -5px; }
.wbm-root .xfw-book { cursor: pointer; min-width: 0; -webkit-tap-highlight-color: transparent; }
.wbm-root .xfw-book:active { opacity: 0.7; }
.wbm-root .xfw-bookname { font-size: 0.82em; line-height: 1.35; margin-top: 7px; padding: 0 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-book.now .xfw-cov { box-shadow: 0 0 0 2px var(--SmartThemeBlurTintColor), 0 0 0 3.5px var(--SmartThemeQuoteColor); }
.wbm-root .xfw-corner { position: absolute; font-size: 10.5px; line-height: 1; padding: 4px 6px; border-radius: 999px; background: rgba(20, 20, 24, 0.62); color: #fff; }
.wbm-root .xfw-corner.l { left: 5px; bottom: 5px; }
.wbm-root .xfw-corner.r { right: 5px; top: 5px; padding: 4px; }
.wbm-root .xfw-corner .xfw-ico { width: 11px; height: 11px; color: #ffd76a; }
.wbm-root .xfw-book.stack { position: relative; z-index: 0; }
.wbm-root .xfw-book.stack .xfw-cov { overflow: visible; background: none; }
.wbm-root .xfw-book.stack .xfw-cov > img { border-radius: inherit; }
.wbm-root .xfw-book.stack .xfw-cov::after { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; transform: translate(4px, -5px); background: rgba(127, 127, 127, 0.32); }
.wbm-root .xfw-shelfbar { position: sticky; top: 0; z-index: 4; display: flex; align-items: center; gap: 2px; padding: 8px 0; flex-shrink: 0; background: var(--SmartThemeBlurTintColor); }
.wbm-root .xfw-find { flex: 1; min-width: 0; position: relative; display: flex; align-items: center; margin-right: 6px; }
.wbm-root .xfw-find > .xfw-ico { position: absolute; left: 11px; opacity: 0.45; width: 1.05em; height: 1.05em; pointer-events: none; z-index: 1; }
#xfw-root .wbm-card .xfw-find input.text_pole[type="search"] { padding: 0 10px 0 34px !important; height: 38px; min-height: 0 !important; margin: 0 !important; width: 100%; box-sizing: border-box; font-size: 0.95em;
  border-color: transparent !important; background: var(--xfw-soft, rgba(127, 127, 127, 0.1)) !important; border-radius: 999px !important; }
.wbm-root .xfw-icobtn { width: 38px; height: 38px; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; cursor: pointer; position: relative; flex-shrink: 0; opacity: 0.75; -webkit-tap-highlight-color: transparent; }
.wbm-root .xfw-icobtn.on { opacity: 1; background: var(--xfw-soft, rgba(127, 127, 127, 0.12)); }
.wbm-root .xfw-icobtn b { position: absolute; top: 3px; right: 2px; min-width: 15px; height: 15px; padding: 0 3px; box-sizing: border-box; border-radius: 999px; font-size: 10px; line-height: 15px; text-align: center;
  background: var(--SmartThemeQuoteColor); color: var(--wbm-on-accent, #fff); }
/* 挑卡：上面那三格 */
.wbm-root .xfw-picks { display: grid; grid-template-columns: 1.12fr 1fr; grid-template-rows: 1fr 1fr; gap: 10px; height: 134px; flex-shrink: 0; }
.wbm-root .xfw-pick { position: relative; overflow: hidden; border-radius: calc(var(--xfw-radius, 8px) + 6px); padding: 0 14px; display: flex; align-items: center; gap: 10px; cursor: pointer; box-sizing: border-box;
  background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor); -webkit-tap-highlight-color: transparent; }
.wbm-root .xfw-pick:active, .wbm-root .xfw-tile:active, .wbm-root .xfw-mini:active { opacity: 0.7; }
.wbm-root .xfw-pick > b { font-weight: 600; font-size: 1em; }
.wbm-root .xfw-pick.big { grid-row: span 2; align-items: flex-end; padding: 0 16px 15px; background: var(--SmartThemeQuoteColor); color: var(--wbm-on-accent, #fff); border-color: transparent; }
.wbm-root .xfw-pick.big > b { font-size: 1.18em; letter-spacing: 0.04em; }
.wbm-root .xfw-fan { position: absolute; right: 18px; top: 16px; width: 74px; height: 84px; }
.wbm-root .xfw-fan > span { position: absolute; width: 50px; height: 70px; border-radius: 7px; border: 1px solid currentColor; box-sizing: border-box; background: var(--SmartThemeQuoteColor); display: flex; align-items: center; justify-content: center; }
.wbm-root .xfw-fan > span:nth-child(1) { left: 0; top: 7px; transform: rotate(-11deg); opacity: 0.5; }
.wbm-root .xfw-fan > span:nth-child(2) { left: 22px; top: 3px; transform: rotate(7deg); }
.wbm-root .xfw-fan .xfw-ico { width: 21px; height: 21px; }
/* 今天 */
.wbm-root .xfw-now > *, .wbm-root .xfw-tidy > * { flex-shrink: 0; }
.wbm-root .xfw-now .xfw-cont { border-radius: calc(var(--xfw-radius, 8px) + 6px); padding: 14px; background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor); display: flex; flex-direction: column; gap: 14px; }
.wbm-root .xfw-conttop { display: flex; gap: 14px; cursor: pointer; }
.wbm-root .xfw-conttext { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; padding-top: 1px; }
.wbm-root .xfw-contname { font-size: 1.15em; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-quiet { font-size: 0.8em; opacity: 0.6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-contsnip { font-size: 0.9em; line-height: 1.6; margin-top: 3px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.wbm-root .xfw-contbtns { display: flex; gap: 8px; }
.wbm-root .xfw-main { flex: 1; min-width: 0; height: 42px; border-radius: 999px; display: flex; align-items: center; justify-content: center; cursor: pointer; font-weight: 600; font-size: 0.95em; background: var(--SmartThemeQuoteColor); color: var(--wbm-on-accent, #fff); }
.wbm-root .xfw-side { max-width: 52%; min-width: 0; height: 42px; box-sizing: border-box; padding: 0 15px; border-radius: 999px; display: flex; align-items: center; gap: 5px; cursor: pointer; font-size: 0.88em; border: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-side > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-bookline { border-top: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-sec + .xfw-bookline, .wbm-root .xfw-tabline + .xfw-bookline { border-top: 0; }
.wbm-root .xfw-line { flex-shrink: 0; display: flex; align-items: center; gap: 12px; min-height: 46px; cursor: pointer; border-top: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-line:first-child { border-top: 0; }
#xfw-root .wbm-card .pm-row.xfw-line { border-radius: 0 !important; }
.wbm-root .xfw-line:active { opacity: 0.7; }
.wbm-root .xfw-linek { width: 3.6em; flex-shrink: 0; font-size: 0.82em; opacity: 0.6; }
.wbm-root .xfw-linev { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.94em; }
.wbm-root .xfw-liner { flex-shrink: 0; font-size: 0.8em; opacity: 0.55; }
.wbm-root .xfw-linego { flex-shrink: 0; font-size: 0.86em; padding: 11px 2px 11px 12px; color: var(--SmartThemeQuoteColor); }
.wbm-root .xfw-contmore { border-top: 1px solid var(--SmartThemeBorderColor); margin-bottom: -8px; }
.wbm-root .xfw-notecard { position: relative; border-radius: calc(var(--xfw-radius, 8px) + 6px); padding: 13px 96px 14px 16px; min-height: 84px; box-sizing: border-box; cursor: pointer; background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-notecard > p { margin: 5px 0 0; font-size: 0.95em; line-height: 1.65; }
.wbm-root .xfw-bunface { position: absolute; right: 10px; bottom: 6px; width: 78px; height: 78px; background: url("${new URL('assets/bunny-room/faces.webp', EXT_URL).href}") no-repeat; background-size: 307.353% auto; }
.wbm-root .xfw-trio { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.wbm-root .xfw-mini { min-width: 0; padding: 11px 13px 12px; border-radius: calc(var(--xfw-radius, 8px) + 4px); cursor: pointer; background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-mini > b { display: block; font-weight: 600; font-size: 1em; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-mini.hot > b { color: #d6282f; }
/* 整理 */
.wbm-root .xfw-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.wbm-root .xfw-tile { min-width: 0; height: 96px; box-sizing: border-box; padding: 13px 13px 12px; border-radius: calc(var(--xfw-radius, 8px) + 6px); cursor: pointer; display: flex; flex-direction: column; justify-content: space-between;
  background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-tile .xfw-ico { width: 1.5em; height: 1.5em; }
.wbm-root .xfw-tile > div { display: flex; align-items: baseline; justify-content: space-between; gap: 4px; }
.wbm-root .xfw-tile b { font-weight: 600; font-size: 0.96em; white-space: nowrap; }
.wbm-root .xfw-tile small { font-size: 0.78em; opacity: 0.5; }
/* 里面几页公用：搜索框、小标题、细线行 */
#xfw-root .wbm-card input[type="search"].text_pole { height: 38px; min-height: 0 !important; padding: 0 15px !important; font-size: 0.95em; border-color: transparent !important; background: var(--xfw-soft, rgba(127, 127, 127, 0.1)) !important; border-radius: 999px !important; }
.wbm-root .xfw-bar { position: static; padding: 0; background: none; }
.wbm-root .xfw-sec { display: flex; align-items: baseline; gap: 6px; padding: 14px 2px 4px; font-size: 0.8em; flex-shrink: 0; }
.wbm-root .xfw-sec > span:first-child { opacity: 0.6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.wbm-root .xfw-sec > small { opacity: 0.45; font-size: 0.95em; }
.wbm-root .xfw-sec > i { flex: 1; }
.wbm-root .xfw-sec + .xfw-line { border-top: 0; }
.wbm-root .xfw-state { font-size: 0.76em; flex-shrink: 0; white-space: nowrap; color: var(--SmartThemeQuoteColor); font-weight: 600; }
.wbm-root .xfw-bindbar { display: flex; align-items: center; gap: 8px; padding: 2px 3px 0; font-size: 0.86em; flex-shrink: 0; }
.wbm-root .xfw-bindbar > .xfw-ico { width: 1.1em; height: 1.1em; opacity: 0.5; }
.wbm-root .xfw-bindbar > span { font-size: 1em !important; padding: 3px 0; }
.wbm-root .xfw-bindbar > span:first-of-type { flex: 1; min-width: 0; opacity: 0.65; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-bindbar > span + span { padding: 3px 4px; }
.wbm-root .xfw-tabline { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 12px 0 6px; flex-shrink: 0; }
.wbm-root .xfw-tabline::-webkit-scrollbar { display: none; }
.wbm-root .xfw-foot { display: flex; align-items: center; gap: 14px; flex-shrink: 0; padding: 8px 2px 16px; }
/* 田字格 */
.wbm-root .xfw-quad { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; flex-shrink: 0; }
.wbm-root .xfw-cell { position: relative; min-width: 0; box-sizing: border-box; padding: 10px 13px 11px; border-radius: calc(var(--xfw-radius, 8px) + 4px); cursor: pointer; background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor); -webkit-tap-highlight-color: transparent; }
.wbm-root .xfw-cell.on { border-color: var(--SmartThemeQuoteColor); }
.wbm-root .xfw-cell:active { opacity: 0.7; }
.wbm-root .xfw-cellk { display: flex; align-items: center; gap: 5px; font-size: 0.78em; opacity: 0.6; }
.wbm-root .xfw-cellk .xfw-ico { width: 1.15em; height: 1.15em; }
.wbm-root .xfw-cellv { font-size: 0.94em; font-weight: 600; margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-cellv.none { font-weight: 400; opacity: 0.45; }
.wbm-root .xfw-hero > .xfw-cov { cursor: pointer; }
#xfw-root .wbm-card .xfw-cell > input.text_pole { border: 0 !important; background: none !important; padding: 0 !important; margin: 2px 0 0 !important; height: 24px; min-height: 0 !important; width: 100%; font-weight: 600; font-size: 0.94em; }
.wbm-root .xfw-field { display: flex; flex-direction: column; gap: 6px; }
.wbm-root .xfw-field > span:first-child { font-size: 0.8em; opacity: 0.6; }
#xfw-root .wbm-card .xfw-field > .text_pole { padding: 9px 12px !important; min-height: 42px; background: var(--xfw-soft, transparent) !important; }
.wbm-root .xfw-cell > select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0 !important; margin: 0; cursor: pointer; font-size: 16px; }
.wbm-root .xfw-quadpanel { margin-top: 10px; padding: 4px 13px 10px; border-radius: calc(var(--xfw-radius, 8px) + 4px); background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor); }
#xfw-root .wbm-card .xfw-quadpanel input[type="search"].text_pole { background: var(--SmartThemeBlurTintColor) !important; margin: 8px 0 2px !important; width: 100%; box-sizing: border-box; }
.wbm-root .xfw-picklist { max-height: 236px; overflow-y: auto; }
.wbm-root .xfw-peekhead { display: flex; align-items: center; min-height: 46px; }
.wbm-root * + .xfw-peekhead { border-top: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-peekname { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; padding: 10px 0; cursor: pointer; font-weight: 600; font-size: 0.94em; }
.wbm-root .xfw-peekname > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-peekname > .xfw-ico { width: 1em; height: 1em; flex-shrink: 0; opacity: 0.5; }
.wbm-root .xfw-peekhead.on .xfw-peekname > .xfw-ico { transform: rotate(180deg); }
.wbm-root .xfw-peekinfo { display: flex; justify-content: space-between; align-items: center; font-size: 0.8em; opacity: 0.6; }
.wbm-root .xfw-peekinfo > u { text-decoration: none; cursor: pointer; padding: 4px 2px 10px 16px; }
.wbm-root .xfw-peekinfo > span { padding: 0 0 6px; }
.wbm-root .xfw-peekinfo:empty { display: none; }
.wbm-root .xfw-peeklist { max-height: 56vh; overflow-y: auto; }
.wbm-root .xfw-peekgroup { display: flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; border-top: 1px solid var(--SmartThemeBorderColor); font-size: 0.92em; font-weight: 600; }
.wbm-root .xfw-peekgroup > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.wbm-root .xfw-peekgroup > small { opacity: 0.55; font-weight: 400; }
.wbm-root .xfw-peekgroup > .xfw-ico { width: 1em; height: 1em; opacity: 0.45; }
.wbm-root .xfw-peekgroup.on > .xfw-ico { transform: rotate(180deg); }
.wbm-root .xfw-entry { flex-shrink: 0; border-top: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-entryrow { display: flex; align-items: center; min-height: 44px; font-size: 0.92em; }
.wbm-root .xfw-entryrow.in, .wbm-root .xfw-entrytext.in { padding-left: 14px; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch { -webkit-appearance: none !important; appearance: none !important; position: relative; display: block !important; width: 40px !important; height: 24px !important; min-width: 40px; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 999px !important; background: color-mix(in srgb, var(--SmartThemeBodyColor) 17%, transparent) !important; box-shadow: none !important; outline: none; transform: none !important; opacity: 1; cursor: pointer; transition: background-color 0.24s ease; flex-shrink: 0; filter: none !important; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch::before { content: "" !important; display: block !important; position: absolute; left: 2px; top: 2px; width: 20px !important; height: 20px !important; margin: 0; border-radius: 50%; background: #fff !important; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.26) !important; clip-path: none !important; transform: none !important; translate: 0 0; transition: translate 0.46s ${Feel.spring}, width 0.2s ease; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch::after { content: none !important; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch:checked { background: var(--SmartThemeQuoteColor) !important; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch:checked::before { translate: 16px 0; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch:active::before { width: 23px !important; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch:checked:active::before { translate: 13px 0; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch:indeterminate { background: color-mix(in srgb, var(--SmartThemeQuoteColor) 45%, transparent) !important; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch:indeterminate::before { translate: 8px 0; }
.wbm-root:is(#xfw-root, #xfs-sheet) input[type="checkbox"].xfw-switch.xfw-switch:disabled { opacity: 0.45; cursor: default; }
.wbm-root .xfw-peekgroup.off > span, .wbm-root .xfw-peekgroup.off > small { opacity: 0.45; }
.wbm-root .xfw-entry.locked .xfw-entryname { opacity: 0.6; }
.wbm-root .xfw-entrytick { display: flex; align-items: center; align-self: stretch; padding: 0 12px 0 2px; margin: 0; cursor: pointer; flex-shrink: 0; }
.wbm-root .xfw-entryname { flex: 1; min-width: 0; align-self: stretch; display: flex; align-items: center; gap: 8px; padding: 9px 0; cursor: pointer; }
.wbm-root .xfw-entryname > span { min-width: 0; overflow-wrap: anywhere; line-height: 1.45; }
.wbm-root .xfw-entryname > small { flex-shrink: 0; font-size: 0.82em; opacity: 0.55; }
.wbm-root .xfw-entryname > b { color: var(--SmartThemeQuoteColor); }
.wbm-root .xfw-entry.on .xfw-entryname > span { font-weight: 600; }
.wbm-root .xfw-entryset { flex-shrink: 0; align-self: stretch; display: flex; align-items: center; padding: 0 3px 0 14px; cursor: pointer; opacity: 0.5; }
.wbm-root .xfw-entryset > .xfw-ico { width: 1.2em; height: 1.2em; }
.wbm-root .xfw-entrytext { padding: 0 2px 14px 2px; font-size: 0.9em; }
.wbm-root .xfw-entrytext > small { display: block; opacity: 0.6; line-height: 1.6; margin-bottom: 6px; overflow-wrap: anywhere; font-size: 0.88em; }
.wbm-root .xfw-entrytext > p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.8; -webkit-user-select: text; user-select: text; }
.wbm-root .xfw-entryend { text-align: center; padding: 12px 0 0; opacity: 0.6; cursor: pointer; font-size: 0.92em; }
/* 细线折叠行 */
.wbm-root .xfw-fold { border-top: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-folds > .xfw-fold:last-child { border-bottom: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-foldhead { display: flex; align-items: center; gap: 8px; min-height: 48px; cursor: pointer; }
.wbm-root .xfw-foldhead > span:first-child { flex: 1; font-size: 0.96em; font-weight: 600; }
.wbm-root .xfw-foldhead > small { font-size: 0.8em; opacity: 0.5; }
.wbm-root .xfw-foldhead > .xfw-ico { width: 0.95em; height: 0.95em; opacity: 0.45; transition: transform 0.18s; }
.wbm-root .xfw-fold.on .xfw-foldhead > .xfw-ico { transform: rotate(180deg); }
.wbm-root .xfw-foldbody { padding: 0 0 14px; font-size: 0.92em; line-height: 1.75; white-space: pre-wrap; word-break: break-word; }
.wbm-root .xfw-nums { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding-bottom: 10px; white-space: normal; }
.wbm-root .xfw-nums::-webkit-scrollbar { display: none; }
.wbm-root .xfw-nums > span { min-width: 34px; height: 30px; box-sizing: border-box; padding: 0 11px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 0.88em; cursor: pointer; border: 1px solid var(--SmartThemeBorderColor); }
.wbm-root .xfw-nums > span.on { background: var(--SmartThemeQuoteColor); color: var(--wbm-on-accent, #fff); border-color: transparent; }
.wbm-root .xfw-dangerline { align-self: center; padding: 14px 24px; font-size: 0.9em; color: #d6282f; color: light-dark(#d6282f, #ff7a78); cursor: pointer; }
/* 一条存档 */
.wbm-root .xfw-save { border: 0; border-top: 1px solid var(--SmartThemeBorderColor); padding: 11px 0 12px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.wbm-root .xfw-savetop { display: flex; gap: 12px; align-items: center; cursor: pointer; min-width: 0; }
.wbm-root .xfw-savename { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbm-root .xfw-savesnip { font-size: 0.84em; opacity: 0.72; line-height: 1.55; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.wbm-root .xfw-save.open .xfw-savesnip { -webkit-line-clamp: 6; }
/* 卡片档案的头 */
.wbm-root .xfw-hero { display: flex; gap: 16px; align-items: stretch; }
.wbm-root .xfw-herotext { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.wbm-root .xfw-heroname { font-size: 1.22em; font-weight: 600; line-height: 1.35; word-break: break-word; }
.wbm-root .xfw-acts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.wbm-root .xfw-act { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 6px 0; font-size: 0.78em; cursor: pointer; opacity: 0.8; }
.wbm-root .xfw-act .xfw-ico { width: 1.75em; height: 1.75em; }
.wbm-root .xfw-act.on { opacity: 1; color: var(--SmartThemeQuoteColor); font-weight: 600; }
.wbm-root .xfw-skinthumb { width: 52px; height: 52px; flex-shrink: 0; border-radius: 10px; box-sizing: border-box;
  border: 1.5px dashed var(--SmartThemeBorderColor, #888); background: center / contain no-repeat; display: flex;
  align-items: center; justify-content: center; font-size: 0.72em; opacity: 0.9; }
.wbm-root .xfw-skinthumb.has { border-style: solid; }
.wbm-root .xfw-skingrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.wbm-root .xfw-skincard { position: relative; border: 1.5px solid var(--SmartThemeBorderColor, #888); border-radius: 12px; overflow: hidden;
  cursor: pointer; background: var(--xfw-soft, transparent); min-width: 0; }
.wbm-root .xfw-skincard.on { border-color: var(--SmartThemeQuoteColor, #d6282f); box-shadow: 0 0 0 2px var(--SmartThemeQuoteColor, #d6282f); }
.wbm-root .xfw-skincard:active { transform: scale(0.98); }
.wbm-root .xfw-skincard-img { height: 70px; background: center / cover no-repeat; display: flex; flex-direction: column; justify-content: center;
  gap: 6px; padding: 0 14px; box-sizing: border-box; }
.wbm-root .xfw-skincard-line { height: 6px; border-radius: 3px; }
.wbm-root .xfw-skincard-name { font-size: 0.82em; padding: 6px 9px; font-weight: bold; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wbm-root .xfw-skincard-check { position: absolute; top: 6px; right: 6px; width: 20px; height: 20px; border-radius: 50%; font-size: 12px;
  display: flex; align-items: center; justify-content: center; background: var(--SmartThemeQuoteColor, #d6282f); color: var(--wbm-on-accent, #fff); }
.wbm-root .xfw-colors { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 12px; }
.wbm-root .xfw-colors label { display: flex; align-items: center; gap: 8px; font-size: 0.88em; cursor: pointer; }
.wbm-root .xfw-colors input[type=color] { width: 34px; height: 28px; padding: 0; border: 1.5px solid var(--SmartThemeBorderColor, #888);
  border-radius: 8px; background: none; flex-shrink: 0; cursor: pointer; }
`;
function loadTheme() {
  try {
    const t = P.localStorage.getItem(THEME_KEY);
    if (t == null && skinOf(FIRST_SKIN)) return FIRST_SKIN; // 第一次用：默认素笺
    return BASE_MODES.includes(t) || skinOf(t) ? t : 'day';
  } catch (e) {
    return 'day';
  }
}

// ==========================================================
//  皮肤：自己做的工作台外观（颜色 + 图片素材）
//  · 颜色、名字存在本机（localStorage），图片存在本机浏览器的 IndexedDB
//  · 能导出成一个 .json 文件，换手机时导进去就行
// ==========================================================
const IDB = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = P.indexedDB.open('xfw_workbench', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('images');
    r.onsuccess = () => res(r.result);
    r.onerror = () => {
      dbp = null;
      rej(r.error || new Error('打不开本机图片库'));
    };
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('images', mode);
      const req = fn(t.objectStore('images'));
      t.oncomplete = () => res(req ? req.result : undefined);
      t.onerror = () => rej(t.error || new Error('本机图片库读写失败'));
      t.onabort = () => rej(t.error || new Error('本机图片库读写失败（空间不够？）'));
    });
  };
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    set: (k, v) => run('readwrite', (s) => s.put(v, k)),
    del: (k) => run('readwrite', (s) => s.delete(k)),
  };
})();

const ON_IOS = /iPhone|iPad|iPod/.test(P.navigator.userAgent) || (/Mac/.test(P.navigator.platform || '') && P.navigator.maxTouchPoints > 1);
// 选文件都从这里走：把系统的选文件控件透明地盖在按钮上，手指直接点到它。
// iPhone 上的 TT酒馆只认手指直接点，代码替点（input.click()）没反应，所以别再用那种写法
function coverFile(node, { accept = '', multiple = false, label = '', onFiles }) {
  const input = doc.createElement('input');
  input.type = 'file';
  input.className = 'xfw-filecover';
  input.multiple = multiple;
  if (accept && (!ON_IOS || /image|video|\.png/.test(accept))) input.accept = accept; // iPhone 上 .json、音频这类不限格式，选好以后各处自己会检查
  if (label) input.setAttribute('aria-label', label);
  // 酒馆默认把选文件控件藏起来，美化也可能改它的样子，这里都写死
  for (const [k, v] of Object.entries({ display: 'block', position: 'absolute', inset: '0', width: '100%', height: '100%', 'max-width': 'none', margin: '0', padding: '0', border: '0', opacity: '0.001', 'font-size': '16px', cursor: 'pointer', 'z-index': '2', visibility: 'visible', 'pointer-events': 'auto', 'border-radius': 'inherit', overflow: 'hidden' })) input.style.setProperty(k, v, 'important');
  input.addEventListener('click', (ev) => ev.stopPropagation());
  input.addEventListener('change', () => {
    const fs = [...(input.files || [])];
    input.value = '';
    if (fs.length) onFiles(multiple ? fs : fs[0]);
  });
  node.style.position = 'relative';
  node.append(input);
  return node;
}
// 把选好的文件交给酒馆自己的上传框，后面走酒馆的流程
function handFile(input, file) {
  const dt = new P.DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new P.Event('change', { bubbles: true }));
}
function blobToDataUrl(blob) {
  return new Promise((res, rej) => {
    const r = new P.FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}
function downloadText(text, filename) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = el('a', { href: url, download: filename, style: { display: 'none' } });
  doc.body.append(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 2000);
}

const Skins = (() => {
  const META_KEY = 'xfw_skins';
  // [位置, 名字, 说明, 最大宽, 最大高, 存成什么格式]
  const SLOTS = [
    ['bg', '背景图', '铺满整个面板，竖图最合适；太花的话把「背景淡化」调高', 1000, 1500, 'image/jpeg'],
    ['banner', '封面图', '在「外观」里当这套皮肤的预览图，宽图（大约 5:2）', 900, 360, 'image/png'],
    ['title', '标题小图', '每一页标题左边的小图，方图、透明底', 160, 160, 'image/png'],
    ['tab_now', '图标 · 今天', '底部页签图标，方图、透明底', 160, 160, 'image/png'],
    ['tab_cards', '图标 · 挑卡、角色卡', '底栏和整理页的图标，方图、透明底', 160, 160, 'image/png'],
    ['tab_personas', '图标 · 人设', '整理页的图标，方图、透明底', 160, 160, 'image/png'],
    ['tab_books', '图标 · 手账、世界书', '底栏和整理页的图标，方图、透明底', 160, 160, 'image/png'],
    ['tab_presets', '图标 · 整理、预设', '底栏和整理页的图标，方图、透明底', 160, 160, 'image/png'],
    ['tab_looks', '图标 · 美化', '整理页的图标，方图、透明底', 160, 160, 'image/png'],
    ['empty', '空状态插图', '「没找到」「还没有」的时候配在提示上面，透明底', 480, 400, 'image/png'],
    ['mascot', '小兔头像', '小兔说话时放在句子最前面，和字一样大；方图、透明底。不放就用手绘线条小兔', 160, 160, 'image/png'],
  ];
  const COLORS = [
    ['bg', '底色'], ['text', '文字'], ['line', '线条 / 边框'], ['accent', '强调色'],
    ['onAccent', '强调色上的字'], ['button', '按钮底'], ['soft', '卡片浅底'], ['input', '输入框底'],
  ];
  // 线条风的底子：奶白底、黑线条、腮红粉点缀，素材到了往里放就行
  const PUPPY = {
    name: '线条小狗',
    colors: { bg: '#fffdf7', text: '#2b2b2b', line: '#2b2b2b', accent: '#e47c90', onAccent: '#2b2b2b', button: '#ffffff', soft: '#fff6ea', input: '#ffffff' },
    veil: 0.8, radius: 14, font: '', css: '',
  };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // 内置皮肤：放在扩展的 skins 文件夹里，跟着扩展一起更新；不占手机空间，也不能删
  let BUILTIN = [];
  const builtinBase = () => new URL('skins/', EXT_URL).href;
  let readyP = null;
  function load() {
    if (!readyP) {
      readyP = (async () => {
        try {
          const res = await P.fetch(new URL('index.json', builtinBase()), { cache: 'no-cache' });
          const data = res.ok ? await res.json() : null;
          BUILTIN = (data?.skins || []).filter((x) => x && x.id && x.name).map((x) => ({ ...x, id: 'b-' + x.id, builtin: true }));
        } catch (e) {
          console.warn('[工作台] 读不到内置皮肤', e);
        }
      })();
    }
    return readyP;
  }
  const builtinNames = () => new Set(BUILTIN.map((x) => x.name));
  const resolveCss = (skin) => (skin?.builtin ? String(skin.css || '').split('%SKIN%/').join(builtinBase()) : skin?.css || '');

  // 自己做的 / 导入的皮肤
  let meta = null;
  function userList() {
    if (!meta) {
      meta = lsGet(META_KEY, null);
      if (!Array.isArray(meta)) meta = [];
    }
    return meta;
  }
  const list = () => [...BUILTIN, ...userList()];
  const get = (id) => list().find((s) => s.id === id) || null;
  const persist = () => lsSet(META_KEY, userList());
  function save(skin) {
    if (skin.builtin) return;
    const l = userList();
    const i = l.findIndex((s) => s.id === skin.id);
    if (i >= 0) l[i] = skin;
    else l.push(skin);
    persist();
  }
  function uniqueName(name) {
    const names = new Set(list().map((s) => s.name));
    if (!names.has(name)) return name;
    for (let i = 2; ; i++) if (!names.has(`${name} ${i}`)) return `${name} ${i}`;
  }
  function create(base = {}) {
    const skin = {
      ...clone(PUPPY), ...clone(base), id: newId(),
      colors: { ...PUPPY.colors, ...(base.colors || {}) },
    };
    skin.name = uniqueName(String(base.name || '新皮肤').trim() || '新皮肤');
    save(skin);
    return skin;
  }
  async function remove(id) {
    if (get(id)?.builtin) return;
    meta = userList().filter((s) => s.id !== id);
    persist();
    for (const [k] of SLOTS) {
      dropUrl(id, k);
      try {
        await IDB.del(`${id}:${k}`);
      } catch (e) { /* 删不掉的图片不影响 */ }
    }
  }

  // ---------- 颜色 ----------
  function rgbOf(color) {
    const s = String(color || '').trim();
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
    if (m) return [+m[1], +m[2], +m[3]];
    const h = /^#([0-9a-f]{3,8})$/i.exec(s);
    if (!h) return null;
    let x = h[1];
    if (x.length <= 4) x = x.split('').map((ch) => ch + ch).join('');
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)];
  }
  const rgba = (color, a) => {
    const c = rgbOf(color);
    return c ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})` : color;
  };
  const isLight = (color) => {
    const c = rgbOf(color);
    return c ? 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 150 : true;
  };
  const toHex = (color, fallback = '#000000') => {
    const c = rgbOf(color);
    return c ? '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') : fallback;
  };
  function palette(skin) {
    const c = { ...PUPPY.colors, ...(skin.colors || {}) };
    const veil = Math.min(1, Math.max(0, Number(skin.veil ?? 0.8)));
    return {
      '--SmartThemeBlurTintColor': c.bg, '--SmartThemeBodyColor': c.text, '--SmartThemeBorderColor': c.line,
      '--SmartThemeQuoteColor': c.accent, '--wbm-on-accent': c.onAccent, '--wbm-btn': c.button, '--wbm-input': c.input,
      '--xfw-soft': rgba(c.soft, 0.9), '--xfw-veil': rgba(c.bg, veil), '--xfw-radius': `${Number(skin.radius ?? 14)}px`,
    };
  }

  // ---------- 图片 ----------
  const urls = new Map(); // 「皮肤:位置」→ 图片地址
  function dropUrl(id, slot) {
    const k = `${id}:${slot}`;
    if (urls.has(k)) URL.revokeObjectURL(urls.get(k));
    urls.delete(k);
  }
  async function readBlob(id, slot) {
    const rec = await IDB.get(`${id}:${slot}`);
    return rec && rec.buf ? new Blob([rec.buf], { type: rec.type || 'image/png' }) : null;
  }
  async function imageUrl(id, slot) {
    const b = BUILTIN.find((s) => s.id === id);
    if (b) {
      const rel = b.images?.[slot];
      return rel ? `${new URL(rel, builtinBase()).href}?v=${encodeURIComponent(Upd.version || '')}` : null;
    }
    const k = `${id}:${slot}`;
    if (urls.has(k)) return urls.get(k);
    const blob = await readBlob(id, slot);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urls.set(k, url);
    return url;
  }
  // 素材图一般很大：按位置缩到合适的尺寸再存，又快又省地方
  async function shrink(file, maxW, maxH, type, fill) {
    const src = URL.createObjectURL(file);
    try {
      const im = await new Promise((res, rej) => {
        const i = new P.Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error('这张图读不出来'));
        i.src = src;
      });
      const scale = Math.min(1, maxW / im.naturalWidth, maxH / im.naturalHeight);
      const w = Math.max(1, Math.round(im.naturalWidth * scale));
      const h = Math.max(1, Math.round(im.naturalHeight * scale));
      const cv = doc.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const g = cv.getContext('2d');
      if (fill) {
        g.fillStyle = fill; // 存成 jpg 时没有透明，先垫底色
        g.fillRect(0, 0, w, h);
      }
      g.drawImage(im, 0, 0, w, h);
      return await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('图片处理失败'))), type, 0.88));
    } finally {
      URL.revokeObjectURL(src);
    }
  }
  async function putBlob(id, slot, blob) {
    await IDB.set(`${id}:${slot}`, { type: blob.type, buf: await blob.arrayBuffer() });
    dropUrl(id, slot);
  }
  async function setImage(skin, slot, file) {
    const def = SLOTS.find((s) => s[0] === slot);
    if (!def) throw new Error('没有这个位置');
    const [, , , w, h, type] = def;
    const blob = await shrink(file, w, h, type, type === 'image/jpeg' ? (skin.colors?.bg || '#ffffff') : null);
    await putBlob(skin.id, slot, blob);
  }
  async function clearImage(skin, slot) {
    await IDB.del(`${skin.id}:${slot}`);
    dropUrl(skin.id, slot);
  }

  // ---------- 贴到面板上 ----------
  let seq = 0;
  async function paint(skin) {
    const root = overlay;
    if (!root) return;
    const my = ++seq;
    let st = root.querySelector('style.xfw-skin-css');
    if (!st) {
      st = el('style', { className: 'xfw-skin-css' });
      root.append(st);
    }
    st.textContent = resolveCss(skin);
    if (!skin) {
      delete root.dataset.skinImgs;
      for (const [k] of SLOTS) root.style.removeProperty('--xfw-img-' + k);
      return;
    }
    const have = [];
    for (const [k] of SLOTS) {
      let url = null;
      try {
        url = await imageUrl(skin.id, k);
      } catch (e) { /* 读不到就当没有 */ }
      if (my !== seq || root !== overlay) return; // 中途又换了皮肤
      if (url) {
        root.style.setProperty('--xfw-img-' + k, `url("${url}")`);
        have.push(k);
      } else root.style.removeProperty('--xfw-img-' + k);
    }
    root.dataset.skinImgs = have.join(' ');
  }

  // ---------- 导出 / 导入 ----------
  async function exportSkin(skin) {
    const images = {};
    for (const [k] of SLOTS) {
      const url = await imageUrl(skin.id, k).catch(() => null);
      if (url) images[k] = await blobToDataUrl(await (await P.fetch(url)).blob());
    }
    const data = {
      type: 'xfw-skin', version: 1, name: skin.name, colors: skin.colors, veil: skin.veil, radius: skin.radius,
      font: skin.font || '', css: skin.css || '', images,
    };
    const safe = String(skin.name || '皮肤').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || '皮肤';
    downloadText(JSON.stringify(data), `工作台皮肤-${safe}.json`);
  }
  async function importSkin(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (e) {
      throw new Error('读不懂这个文件');
    }
    if (!data || data.type !== 'xfw-skin' || typeof data.colors !== 'object') throw new Error('这不是工作台皮肤文件');
    const fields = {
      name: data.name, colors: data.colors, veil: data.veil, radius: data.radius,
      font: typeof data.font === 'string' ? data.font : '', css: typeof data.css === 'string' ? data.css : '',
    };
    const same = userList().find((s) => s.name === String(data.name || '').trim());
    let skin;
    if (same && (await askConfirm(`已经有一个叫「${same.name}」的皮肤了`, ['确定 = 用新文件覆盖它；取消 = 另存一份']))) {
      Object.assign(same, clone(fields), { colors: { ...PUPPY.colors, ...(data.colors || {}) } });
      save(same);
      skin = same;
      for (const [k] of SLOTS) await clearImage(skin, k).catch(() => {}); // 旧图先清掉，下面按新文件放
    } else {
      skin = create(fields);
    }
    for (const [k] of SLOTS) {
      const src = data.images?.[k];
      if (typeof src !== 'string' || !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(src)) continue;
      const blob = await (await P.fetch(src)).blob();
      await putBlob(skin.id, k, blob);
    }
    return skin;
  }

  // 复制一份（内置皮肤想改的时候用）：颜色、CSS、图片都带上
  async function copyOf(skin) {
    const copy = create({
      name: skin.name + '（我的）', colors: skin.colors, veil: skin.veil, radius: skin.radius, font: skin.font || '', css: resolveCss(skin),
    });
    for (const [k] of SLOTS) {
      const url = await imageUrl(skin.id, k).catch(() => null);
      if (!url) continue;
      try {
        await putBlob(copy.id, k, await (await P.fetch(url)).blob());
      } catch (e) { /* 这一张没复制成也不影响 */ }
    }
    return copy;
  }

  return { SLOTS, COLORS, load, builtinNames, list, get, save, create, remove, copyOf, palette, isLight, toHex, imageUrl, setImage, clearImage, paint, exportSkin, importSkin };
})();

// 能切换的配色：三种自带的 + 自己做的皮肤（skin:编号）
const BASE_MODES = ['day', 'night', 'sync'];
const skinOf = (mode) => (String(mode || '').startsWith('skin:') ? Skins.get(String(mode).slice(5)) : null);
const FIRST_SKIN = 'skin:b-sujian'; // 素笺排在最前面，没选过外观时默认用它
const allModes = () => {
  const skins = Skins.list().map((s) => 'skin:' + s.id);
  return skins.includes(FIRST_SKIN) ? [FIRST_SKIN, ...BASE_MODES, ...skins.filter((m) => m !== FIRST_SKIN)] : [...BASE_MODES, ...skins];
};
const modeIcon = (mode) => (skinOf(mode) ? '✿' : THEME_ICON[mode] || THEME_ICON.day);
function modeName(mode) {
  const s = skinOf(mode);
  if (!s) return THEME_NAME[mode] || THEME_NAME.day;
  return !s.builtin && Skins.builtinNames().has(s.name) ? `${s.name}（导入的）` : s.name;
}
function nextMode(mode) {
  const l = allModes();
  return l[(l.indexOf(mode) + 1) % l.length];
}
function setMode(mode) {
  try {
    P.localStorage.setItem(THEME_KEY, mode);
  } catch (e) { /* 存不了也照样切换 */ }
  applyTheme(mode);
  paintThemeButtons();
  Shell.learn();
  Shell.sync();
}

// ---------- 小工具（「当前」页和外壳用；三个页签各有自己的一份，和原来一样） ----------
function el(tag, props = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') Object.assign(node.style, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node[k] = v;
  }
  for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
  return node;
}
function btn(text, onClick, extraStyle = {}) {
  return el('div', {
    className: 'menu_button', textContent: text, onclick: onClick,
    style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
  });
}
function chip(text, active, onClick, extra = {}) {
  return el('span', {
    textContent: text,
    onclick: (ev) => { ev.stopPropagation(); onClick && onClick(); },
    style: {
      fontSize: '0.8em', padding: '3px 10px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
      border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
      background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
      color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', ...extra,
    },
  });
}
const muted = (text, extra = {}) => el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.6', ...extra } });
// 胶囊开关：几个选项连成一条，选中的那格填满（陪伴页那排一样的样子）
function capsule(items, on, pick, { cls = '', fill = false, size = '0.85em', pad = '4px 12px' } = {}) {
  return Feel.seg(el('div', {
    className: 'xfw-capsule xfw-seg small' + (cls ? ' ' + cls : ''),
    style: { display: fill ? 'flex' : 'inline-flex', gap: '4px', padding: '3px', borderRadius: '999px', border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', background: 'rgba(127, 127, 127, 0.08)', boxSizing: 'border-box' },
  }, items.map(([k, t]) => el('span', {
    className: 'xfw-segitem' + (k === on ? ' on' : ''), textContent: t,
    onclick: (ev) => { ev.stopPropagation(); if (k !== on) pick(k); },
    style: { ...(fill ? { flex: '1' } : {}), textAlign: 'center', padding: pad, borderRadius: '999px', fontSize: size, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap',
      ...(k === on ? { background: 'var(--SmartThemeQuoteColor, #c8885a)', color: 'var(--wbm-on-accent, #fff)', fontWeight: 'bold' } : { opacity: '0.75' }) },
  }))), items.map((x) => x[1]).join('|'));
}
const escHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// 确认框：用酒馆自己的弹窗（手机、TT 上都靠得住），没有的话退回浏览器自带的
async function askConfirm(title, lines) {
  const html = [].concat(lines).filter(Boolean).map((l) => `<div style="margin:4px 0">${l}</div>`).join('');
  const c = ctx();
  try {
    if (c.Popup?.show?.confirm) return !!(await c.Popup.show.confirm(escHtml(title), html));
    if (typeof c.callGenericPopup === 'function' && c.POPUP_TYPE) {
      return !!(await c.callGenericPopup(`<h3>${escHtml(title)}</h3>${html}`, c.POPUP_TYPE.CONFIRM));
    }
  } catch (e) {
    console.warn('[工作台] 弹窗失败，改用浏览器确认框', e);
  }
  return P.confirm(`${title}\n\n${html.replace(/<[^>]+>/g, '\n').replace(/\n+/g, '\n').trim()}`);
}
// 输入框：同样用酒馆自己的弹窗（TT 上浏览器自带的 prompt 弹不出来），没有的话退回浏览器自带的
async function askInput(title, def = '') {
  const c = ctx();
  try {
    if (c.Popup?.show?.input) {
      const v = await c.Popup.show.input(escHtml(title), '', def);
      return v == null || v === false ? null : String(v);
    }
    if (typeof c.callGenericPopup === 'function' && c.POPUP_TYPE && c.POPUP_TYPE.INPUT != null) {
      const v = await c.callGenericPopup(`<h3>${escHtml(title)}</h3>`, c.POPUP_TYPE.INPUT, def);
      return v == null || v === false ? null : String(v);
    }
  } catch (e) {
    console.warn('[工作台] 弹窗失败，改用浏览器输入框', e);
  }
  return P.prompt(title, def);
}
// 删一本世界书：优先用酒馆自己的删除（会顺手更新世界书列表和全局选择），不行再用酒馆助手，最后直接调接口
async function deleteBook(name) {
  const wi = await stModule('scripts/world-info.js').catch(() => null);
  if (typeof wi?.deleteWorldInfo === 'function') return !!(await wi.deleteWorldInfo(name));
  if (hasTH('deleteWorldbook')) return !!(await TH.deleteWorldbook(name));
  if (hasTH('deleteLorebook')) return !!(await TH.deleteLorebook(name));
  const res = await P.fetch(apiUrl('api/worldinfo/delete'), { method: 'POST', headers: stHeaders(), body: JSON.stringify({ name }) });
  return res.ok;
}
// ---------- 角色卡自带的世界书（卡文件里内嵌的 character_book）----------
// 酒馆导入卡时不会顺手把它变成世界书，要打开卡点「导入」才有；这里帮忙一次导好、绑到卡上
const loreMade = new Set(); // 这次打开酒馆期间导过的，世界书列表还没刷新时也认得
// 酒馆会把读过的世界书记在内存里（没有的书读到的是空的，也会记下）。读不到酒馆内部模块时（比如 TT）清不掉这份记忆，
// 新导的世界书要重进一次酒馆才显示内容，导完提醒一下
let loreNeedsReload = false;
async function allBookNames() {
  try {
    if (hasTH('getWorldbookNames')) return [...((await TH.getWorldbookNames()) || []), ...loreMade];
  } catch (e) { /* 用下面的 */ }
  const wi = await stModule('scripts/world-info.js').catch(() => null);
  return [...(Array.isArray(wi?.world_names) ? wi.world_names : []), ...loreMade];
}
// 卡的世界书信息记在本地：酒馆开了懒加载时，列表里的卡只有简要信息，不知道卡里带没带世界书、绑的是哪本；
// 读过一次全卡就记下来（按卡的内容大小认），下次打开酒馆就不用再把几百张卡读一遍，只读新卡和改过的卡
// 记法：{ 头像: [内容大小, 绑的世界书, 卡里自带世界书的名字, 自带世界书的条目数] }
const CM_KEY = 'xf_card_meta';
let cmTimer = null;
function cmStore() {
  const es = ctx().extensionSettings;
  if (!es[CM_KEY] || typeof es[CM_KEY] !== 'object' || Array.isArray(es[CM_KEY])) es[CM_KEY] = {};
  return es[CM_KEY];
}
function cmSave() {
  clearTimeout(cmTimer);
  cmTimer = setTimeout(() => ctx().saveSettingsDebounced?.(), 1500);
}
const cmSize = (c) => Number(c?.data_size) || 0;
function cardMeta(c) {
  if (!c?.avatar) return null;
  const S = cmStore();
  if (!c.shallow) {
    const book = c.data?.character_book;
    const n = Array.isArray(book?.entries) ? book.entries.length : 0;
    const rec = [cmSize(c), String(c.data?.extensions?.world || ''), n ? String(book.name || '').trim() || `${c.name || ''}'s Lorebook` : '', n];
    const old = S[c.avatar];
    if (!Array.isArray(old) || old.join('\u0001') !== rec.join('\u0001')) {
      S[c.avatar] = rec;
      cmSave();
    }
    return { world: rec[1], lore: rec[2], loreN: n };
  }
  const r = S[c.avatar];
  if (!Array.isArray(r) || r[0] !== cmSize(c)) return null; // 没读过，或者卡改过了
  const ext = c.data?.extensions;
  return { world: ext && 'world' in ext ? String(ext.world || '') : r[1], lore: r[2], loreN: r[3] };
}
// 卡上绑的主世界书（卡没读全时用记下来的）
const cardWorld = (c) => c?.data?.extensions?.world || (c?.shallow ? cardMeta(c)?.world : '') || '';
const loreName = (c) => (c?.shallow ? cardMeta(c)?.lore : '') || String(c?.data?.character_book?.name || '').trim() || `${c?.name || ''}'s Lorebook`;
const hasLore = (c) => (c?.shallow ? !!cardMeta(c)?.loreN : Array.isArray(c?.data?.character_book?.entries) && c.data.character_book.entries.length > 0);
// 这张卡的世界书是不是还没弄好：卡里带着世界书，可是卡上没绑着一本存在的世界书
// （同名的世界书已经有了也算没弄好：导入时会看是不是同一本，是就绑上，不是就另起名字）
const emptyBooks = new Set(); // 查过、确实一条条目都没有的世界书
function loreMissing(c, names) {
  if (!hasLore(c)) return false;
  const bound = cardWorld(c);
  return !(bound && names.includes(bound) && !emptyBooks.has(bound));
}
// 和酒馆的 convertCharacterBook 一样（读不到酒馆模块时用）
function convertLore(book) {
  const out = { entries: {}, originalData: book };
  book.entries.forEach((e, i) => {
    const id = e.id ?? i;
    const x = e.extensions || {};
    out.entries[id] = {
      uid: id, key: e.keys || [], keysecondary: e.secondary_keys || [], comment: e.comment || '', content: e.content || '',
      constant: !!e.constant, vectorized: !!x.vectorized, selective: !!e.selective, selectiveLogic: x.selectiveLogic ?? 0,
      addMemo: !!e.comment, order: e.insertion_order ?? 100, position: x.position ?? (e.position === 'before_char' ? 0 : 1),
      disable: e.enabled === false, excludeRecursion: !!x.exclude_recursion, preventRecursion: !!x.prevent_recursion,
      delayUntilRecursion: !!x.delay_until_recursion, probability: x.probability ?? 100, useProbability: x.useProbability ?? true,
      depth: x.depth ?? 4, group: x.group || '', groupOverride: !!x.group_override, groupWeight: x.group_weight ?? 100,
      scanDepth: x.scan_depth ?? null, caseSensitive: x.case_sensitive ?? null, matchWholeWords: x.match_whole_words ?? null,
      useGroupScoring: x.use_group_scoring ?? null, automationId: x.automation_id || '', role: x.role ?? 0,
      sticky: x.sticky ?? null, cooldown: x.cooldown ?? null, delay: x.delay ?? null, displayIndex: x.display_index ?? i,
      outletName: x.outlet_name || '', triggers: x.triggers || [], ignoreBudget: !!x.ignore_budget, extensions: x,
    };
  });
  return out;
}
// 把卡里的世界书写成一本世界书（同名的会被覆盖），写完读回来核对条目数
async function writeLore(c, name) {
  const wi = await stModule('scripts/world-info.js').catch(() => null);
  const book = JSON.parse(JSON.stringify(c.data.character_book));
  const want = book.entries.length;
  const data = typeof wi?.convertCharacterBook === 'function' ? wi.convertCharacterBook(book) : convertLore(book);
  const got = Object.keys(data.entries || {}).length;
  if (!got) throw new Error(`卡里的世界书有 ${want} 条，但转换以后一条都没剩`);
  const post = async () => {
    const r = await P.fetch(apiUrl('api/worldinfo/edit'), { method: 'POST', headers: stHeaders(), body: JSON.stringify({ name, data }) });
    if (!r.ok) throw new Error(`酒馆返回 ${r.status}`);
  };
  if (typeof wi?.saveWorldInfo === 'function') await wi.saveWorldInfo(name, data, true); // 酒馆自己存，内存里那份也一起换掉
  else {
    await post();
    loreNeedsReload = true;
  }
  let n = await bookEntryCount(name);
  if (n === 0) {
    await post(); // 酒馆自己的保存没写进去：直接调接口再写一次
    n = await bookEntryCount(name);
    try {
      wi?.worldInfoCache?.delete?.(name);
    } catch (e) { /* 清不掉就重进 */ }
  }
  if (n === 0) throw new Error('写进去以后读回来是空的');
  emptyBooks.delete(name);
  loreMade.add(name);
  try {
    await wi?.updateWorldInfoList?.();
  } catch (e) { /* 列表晚点刷新也没关系 */ }
  return n;
}
async function bookEntryCount(name) {
  try {
    const r = await P.fetch(apiUrl('api/worldinfo/get'), { method: 'POST', headers: stHeaders(), body: JSON.stringify({ name }) });
    if (!r.ok) return -1;
    return Object.keys((await r.json())?.entries || {}).length;
  } catch (e) {
    return -1;
  }
}
// 把一张卡自带的世界书导进来并绑上：同名的世界书已经有了、条目数也一样，就当是同一本，直接绑；
// 同名但不一样，就另起一个「书名（卡名）」，不覆盖你原来那本
async function importCardLore(avatar, names) {
  const list = ctx().characters || [];
  let idx = list.findIndex((c) => c && c.avatar === avatar);
  if (idx < 0) return 'gone';
  try {
    await ctx().unshallowCharacter?.(idx);
  } catch (e) { /* 读不全就用现有的 */ }
  idx = list.findIndex((c) => c && c.avatar === avatar);
  const c = list[idx];
  if (!hasLore(c)) return 'none';
  names = names || (await allBookNames());
  if (!loreMissing(c, names)) return 'has';
  const bound = c.data?.extensions?.world;
  let name = loreName(c);
  let overwrite = false;
  if (bound && emptyBooks.has(bound)) {
    // 绑着的那本是空的：直接用卡里的世界书把它填上
    name = bound;
    overwrite = true;
  } else if (names.includes(name) && (await bookEntryCount(name)) === 0) {
    overwrite = true; // 同名的那本是空的，填上就好
  } else if (names.includes(name)) {
    const n = await bookEntryCount(name);
    if (n !== c.data.character_book.entries.length) {
      let k = 1;
      const base = `${name}（${c.name}）`;
      name = base;
      while (names.includes(name)) name = `${base}${++k}`;
    }
  }
  if (!names.includes(name) || overwrite) {
    await writeLore(c, name);
    names.push(name);
  }
  // 绑到卡上（主世界书）
  if (c.data?.extensions?.world !== name) {
    const r = await P.fetch(apiUrl('api/characters/merge-attributes'), {
      method: 'POST', headers: stHeaders(), body: JSON.stringify({ avatar, data: { extensions: { world: name } } }),
    });
    if (!r.ok) throw new Error(`世界书导好了，但没绑上卡（酒馆返回 ${r.status}）`);
    c.data = c.data || {};
    c.data.extensions = c.data.extensions || {};
    c.data.extensions.world = name;
  }
  return 'made';
}
// 长文本：「内容」标题行（字数 + ⤢ 大屏），点 ⤢ 盖满整个面板来看 / 改，确定后写回原来的输入框
function bigEditor(ta, title) {
  const card = ta.closest('.wbm-card, #xfs-sheet');
  if (!card) return;
  card.classList.add('xfw-zoomed');
  const solid = (() => {
    const bg = P.getComputedStyle(card).backgroundColor || '';
    const m = bg.match(/rgba?\(([^)]+)\)/);
    if (!m) return bg || '#222';
    const [r, g, b] = m[1].split(',').map((x) => x.trim());
    return `rgb(${r}, ${g}, ${b})`;
  })();
  const readOnly = ta.readOnly || ta.disabled;
  const big = el('textarea', {
    className: 'text_pole',
    style: { flex: '1', minHeight: '0', width: '100%', boxSizing: 'border-box', resize: 'none', margin: '0', lineHeight: '1.65', fontFamily: 'inherit', fontSize: '1em' },
  });
  big.value = ta.value;
  big.readOnly = readOnly;
  const count = el('span', { style: { fontSize: '0.8em', opacity: '0.6' } });
  const recount = () => { count.textContent = `${big.value.length} 字`; };
  big.addEventListener('input', recount);
  recount();
  const close = () => {
    layer.remove();
    card.classList.remove('xfw-zoomed');
    card.removeEventListener('keydown', onKey, true);
  };
  const done = () => {
    if (!readOnly && big.value !== ta.value) {
      ta.value = big.value;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    close();
  };
  const onKey = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
  card.addEventListener('keydown', onKey, true);
  const layer = el('div', {
    className: 'xfw-bigedit',
    style: { position: 'absolute', inset: '0', zIndex: '20', display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', boxSizing: 'border-box', background: solid, borderRadius: 'inherit' },
  }, [
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: '0' } }, [
      el('b', { textContent: title || '内容', style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
      count,
    ]),
    big,
    el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end', flexShrink: '0' } }, readOnly
      ? [btn('关闭', close, { fontWeight: 'bold' })]
      : [btn('取消', close), btn('确定', done, { fontWeight: 'bold' })]),
  ]);
  // 不自动聚焦：手机上一聚焦就会弹出键盘，想改的时候点一下文字再打字
  card.append(layer);
}
function contentField(label, ta, count, title) {
  const expand = el('div', {
    className: 'menu_button xfw-expand', title: '大屏查看 / 编辑',
    onclick: () => bigEditor(ta, title),
    style: { margin: '0', padding: '3px 7px', fontSize: '0.85em', lineHeight: '1', flexShrink: '0' },
  }, [el('i', { className: 'fa-solid fa-maximize' })]);
  return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0' } }, [
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
      el('span', { textContent: label, style: { fontSize: '0.82em', opacity: '0.75', flex: '1' } }),
      count,
      expand,
    ]),
    ta,
  ]);
}
// 危险操作的按钮（删除）
function dangerBtn(text, onClick) {
  const b = btn(text, onClick, { color: '#d6282f', borderColor: '#d6282f', textAlign: 'center' });
  b.classList.add('xfw-danger');
  return b;
}
// 「没找到 / 还没有」这类空提示：皮肤里有「空状态插图」时会在上面配一张图
// 小兔：放在一句话前面，像是小兔在说
function bunIcon() {
  const s = doc.createElement('span');
  s.className = 'xfw-bun';
  s.setAttribute('aria-hidden', 'true');
  return s;
}
// 复制到剪贴板：新接口不行（比如不是安全上下文）就退回老办法
async function copyText(t) {
  try {
    await navigator.clipboard.writeText(String(t));
    return true;
  } catch (e) { /* 换老办法 */ }
  try {
    const ta = doc.createElement('textarea');
    ta.value = String(t);
    Object.assign(ta.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
    doc.body.append(ta);
    ta.select();
    const ok = doc.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}
// 抽卡的小月亮（简笔画、空心，跟着字的颜色）
function moonIcon() {
  const s = doc.createElement('span');
  s.className = 'xfw-moon';
  s.setAttribute('aria-hidden', 'true');
  return s;
}
// 细线图标（跟着字的颜色）
const ICO = {
  home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1ZM10 20v-5h4v5',
  moon: 'M20 14.5A8.5 8.5 0 1 1 10 4a7 7 0 0 0 10 10.5Z',
  diary: 'M6 4h12a1 1 0 0 1 1 1v15H7a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1ZM5 18a2 2 0 0 1 2-2h12M9 8h6',
  box: 'M4 5h16v5H4ZM5 10v9h14v-9M10 14h4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16.2 16.2 20.500 20.500',
  filter: 'M4 7h16M7 12h10M10 17h4',
  sort: 'M8 5v14M4.500 15.500 8 19l3.500-3.500M16 19V5M12.500 8.500 16 5l3.500 3.500',
  plus: 'M12 5v14M5 12h14',
  bulb: 'M9 17h6M10 20h4M12 4a5.500 5.500 0 0 0-3.300 9.900c.8.6 1.300 1.300 1.300 2.100h4c0-.8.5-1.500 1.300-2.100A5.500 5.500 0 0 0 12 4Z',
  star: 'm12 4 2.500 5.100 5.500.8-4 3.900 1 5.500-5-2.600-5 2.600 1-5.500-4-3.900 5.500-.8Z',
  card: 'M7 4h10a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM9 16c.4-1.500 1.600-2 3-2s2.600.5 3 2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5 20c.6-3.600 3.400-5.500 7-5.500s6.400 1.900 7 5.500',
  book: 'M12 6c-2-1.500-5-2-8-1.500v13c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500v-13C17 4 14 4.500 12 6ZM12 6v13',
  slide: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  brush: 'M5 19c3 .5 5-.5 5-3a2.500 2.500 0 0 0-5 0c0 1.500-.5 2-1.500 2.500M10 14l8-9 2 2-9 8',
  clock: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM12 8v4.500l3 1.500',
  photo: 'M4 6h16v12H4ZM4 15l4.500-4 4 3.500L15 12l5 4M15.500 9.500h.01',
  pen: 'M5 19l1-4L16 5l3 3L9 18ZM14 7l3 3',
  swap: 'M20 11a8 8 0 0 0-14-4.600L4 8.500M4 4v4.500h4.500M4 13a8 8 0 0 0 14 4.600l2-2.100M20 20v-4.500h-4.500',
  tag: 'M4 5v6l8.500 8.500 7-7L11 4H5a1 1 0 0 0-1 1ZM8 8h.01',
  down: 'm6 9.500 6 6 6-6',
  link: 'M10 14a4 4 0 0 0 6 .4l2.600-2.600a4 4 0 0 0-5.700-5.700L11.500 7.500M14 10a4 4 0 0 0-6-.4l-2.600 2.600a4 4 0 0 0 5.700 5.700l1.400-1.400',
  chat: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 3.500V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  books: 'M5 4h4v16H5ZM9 6h4v14H9ZM14 7.500l3.800-1 3.200 12.500-3.800 1Z',
  pin: 'M9 4h6l-.8 6 2.800 3H7l2.800-3ZM12 13v7',
  out: 'M12 15V4M8 7.500 12 4l4 3.500M5 14v5h14v-5',
  trash: 'M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7M10.500 10.500v5.500M13.500 10.500v5.500',
  dots: 'M5 12a.8.8 0 1 0 1.600 0 .8.8 0 0 0-1.600 0ZM11.200 12a.8.8 0 1 0 1.600 0 .8.8 0 0 0-1.600 0ZM17.400 12a.8.8 0 1 0 1.600 0 .8.8 0 0 0-1.600 0Z',
  spark: 'M12 4c.6 4.500 2.500 6.500 7 7-4.500.6-6.500 2.500-7 7-.6-4.500-2.500-6.500-7-7 4.500-.6 6.500-2.500 7-7Z',
};
function ico(name, fill = false) {
  const i = doc.createElement('i');
  i.className = 'xfw-ico';
  i.setAttribute('aria-hidden', 'true');
  i.innerHTML = `<svg viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${ICO[name] || ''}"/></svg>`;
  return i;
}
// 点一下就行的小圆图标（搜索旁边那几个）
function icoBtn(name, label, onClick, { on = false, n = 0 } = {}) {
  const b = el('div', { className: 'xfw-icobtn' + (on ? ' on' : ''), title: label, onclick: (ev) => { ev.stopPropagation(); onClick(); } }, [ico(name), n ? el('b', { textContent: String(n) }) : null]);
  b.setAttribute('role', 'button');
  b.setAttribute('aria-label', label);
  return b;
}
// 选文件用的小圆图标
const fileBtn = (name, label, accept, onFiles) => coverFile(el('div', { className: 'xfw-icobtn xfw-filebtn', title: label }, [ico(name)]), { accept, multiple: true, label, onFiles });
// 小标题：字 · 数 · 右边的东西
function secHead(text, n, extra) {
  return el('div', { className: 'xfw-sec' }, [el('span', { textContent: text }), n != null ? el('small', { textContent: String(n) }) : null, el('i'), extra || null]);
}
// 搜索框 + 右边几个小圆图标
function toolBar(search, icons = []) {
  return el('div', { className: 'xfw-shelfbar xfw-bar' }, [el('div', { className: 'xfw-find', style: icons.length ? {} : { marginRight: '0' } }, [ico('search'), search]), ...icons]);
}
// 田字格里的一格：小字写是什么，大字写现在是哪个
function quadCell(icon, label, value, none, onClick) {
  const v = el('div', { className: 'xfw-cellv' + (value ? '' : ' none'), textContent: value || none });
  const c = el('div', { className: 'xfw-cell', onclick: onClick || null }, [el('div', { className: 'xfw-cellk' }, [ico(icon), el('span', { textContent: label })]), v]);
  c.setAttribute('role', 'button');
  c.setAttribute('aria-label', `${label}：${value || none}`);
  return c;
}
// 挑一本世界书：搜索框 + 能滚动的名单
function bookPickList(books, skip, onPick, hint, none = '没有别的世界书了') {
  const q = el('input', { className: 'text_pole', type: 'search', placeholder: hint });
  const list = el('div', { className: 'xfw-picklist' });
  const paint = () => {
    const w = q.value.trim().toLowerCase();
    const hit = books.filter((n) => !skip.includes(n) && (!w || n.toLowerCase().includes(w)));
    list.replaceChildren(...hit.slice(0, 60).map((n) => el('div', { className: 'xfw-line', onclick: () => onPick(n) }, [el('span', { className: 'xfw-linev', textContent: n }), el('span', { className: 'xfw-liner', textContent: '＋' })])),
      ...(hit.length > 60 ? [muted(`还有 ${hit.length - 60} 个，打几个字找`, { padding: '8px 0' })] : hit.length ? [] : [muted(none, { padding: '8px 0' })]));
  };
  q.addEventListener('input', paint);
  paint();
  return [q, list];
}
// 已经挂着的一行：点名字过去看，右边能拿掉
const boundRow = (name, go, off, goText = '›') => el('div', { className: 'xfw-line', onclick: go }, [
  el('span', { className: 'xfw-linev', textContent: name, style: { fontWeight: '600' } }),
  el('span', { className: 'xfw-linego', textContent: '拿掉', onclick: (ev) => { ev.stopPropagation(); off(); } }),
  el('span', { className: 'xfw-liner', textContent: goText }),
]);
const foldOpen = new Set(); // 展开着的折叠行（这次打开酒馆期间记着，换一张卡还是同样的展开状态）
// 细线折叠行：点标题展开；内容第一次展开时才画
function foldRow(key, title, note, fill) {
  const body = el('div', { className: 'xfw-foldbody' });
  const f = el('div', { className: 'xfw-fold' });
  let drawn = false;
  const paint = () => {
    const on = foldOpen.has(key);
    f.classList.toggle('on', on);
    body.style.display = on ? '' : 'none';
    if (on && !drawn) {
      drawn = true;
      fill(body);
    }
  };
  const head = el('div', { className: 'xfw-foldhead', onclick: () => { if (foldOpen.has(key)) foldOpen.delete(key); else foldOpen.add(key); paint(); } },
    [el('span', { textContent: title }), note ? el('small', { textContent: note }) : null, ico('down')]);
  head.setAttribute('role', 'button');
  f.append(head, body);
  paint();
  return f;
}
// 小兔的表情贴纸（合作版房间里那一套，这里只取一格）
const FACES = { hello: [16, 12], curious: [412, 12], think: [810, 12], giggle: [409, 412], mail: [819, 415], pat: [1, 811] };
function bunFace(name) {
  const [x, y] = FACES[name] || FACES.hello;
  const s = doc.createElement('span');
  s.className = 'xfw-bunface';
  s.setAttribute('aria-hidden', 'true');
  s.style.backgroundPosition = `${(x / 846) * 100}% ${(y / 846) * 100}%`;
  return s;
}
// ==========================================================
//  封面：酒馆的缩略图只有 96×144，放大铺成书架会糊。
//  看得见的卡才去读原图，缩成一张小图存在本机（IndexedDB），下次直接用；原图换了会自己重做
// ==========================================================
const Covers = (() => {
  const W = 330;
  const H = 440;
  const mem = new Map(); // 头像文件名 → { url, sig }
  const checked = new Set();
  const jobs = [];
  let running = 0;
  const full = (av) => new URL('characters/' + encodeURIComponent(av), doc.baseURI).href;
  const key = (av) => 'cover:' + av;
  // 原图有没有换过：看文件大小和修改时间；酒馆不给就不查
  async function sigOf(av) {
    try {
      const r = await P.fetch(full(av), { method: 'HEAD', cache: 'no-cache' });
      if (!r.ok) return '';
      const sig = [r.headers.get('last-modified') || '', r.headers.get('content-length') || ''].join('|');
      return sig === '|' ? '' : sig;
    } catch (e) {
      return '';
    }
  }
  const loadImg = (src) => new Promise((res, rej) => {
    const i = new P.Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('原图没读出来'));
    i.src = src;
  });
  async function make(av, bust) {
    const src = full(av) + (bust ? '?t=' + Date.now() : '');
    const i = await loadImg(src);
    const w = i.naturalWidth;
    const h = i.naturalHeight;
    if (!w || !h) throw new Error('原图是空的');
    const k = Math.max(W / w, H / h);
    const c = doc.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#e9e9ec';
    g.fillRect(0, 0, W, H);
    g.imageSmoothingQuality = 'high';
    g.drawImage(i, (w - W / k) / 2, 0, W / k, H / k, 0, 0, W, H); // 靠上裁：脸多半在上半截
    i.src = '';
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.84));
    c.width = c.height = 0;
    if (!blob) throw new Error('没画出来');
    return blob;
  }
  const keep = (av, blob, sig) => {
    const old = mem.get(av);
    if (old) setTimeout(() => URL.revokeObjectURL(old.url), 4000);
    const rec = { url: URL.createObjectURL(blob), sig };
    mem.set(av, rec);
    return rec;
  };
  async function get(av) {
    let rec = mem.get(av);
    if (!rec) {
      const saved = await IDB.get(key(av)).catch(() => null);
      if (saved?.blob) rec = keep(av, saved.blob, saved.sig || '');
    }
    if (rec && checked.has(av)) return { rec };
    checked.add(av);
    const later = (async () => {
      const sig = await sigOf(av);
      if (rec && (!sig || sig === rec.sig)) return null;
      const blob = await make(av, !!rec);
      const fresh = keep(av, blob, sig);
      IDB.set(key(av), { blob, sig, at: Date.now() }).catch(() => {});
      return fresh;
    })();
    return { rec, later };
  }
  function pump() {
    while (running < 2 && jobs.length) {
      const { av, node } = jobs.shift();
      if (!node.isConnected) continue;
      running++;
      const put = (rec) => { if (rec && node.isConnected) node.src = rec.url; };
      get(av).then(({ rec, later }) => {
        put(rec);
        return later;
      }).then(put).catch(() => {}).finally(() => {
        running--;
        pump();
      });
    }
  }
  const io = P.IntersectionObserver ? new P.IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      jobs.push({ av: e.target.dataset.av, node: e.target });
    }
    pump();
  }, { rootMargin: '200px' }) : null;
  // 一张封面：先放缩略图，看得见时换成清楚的
  function node(av, name, thumb, style = {}) {
    const box = el('div', { className: 'xfw-cov', style }, [el('span', { className: 'xfw-covchar', textContent: [...String(name || '?')][0] || '?' })]);
    const i = el('img', { alt: '', src: mem.get(av)?.url || thumb });
    i.decoding = 'async';
    i.dataset.av = av;
    i.addEventListener('error', () => { if (i.src !== thumb) i.src = thumb; else i.style.visibility = 'hidden'; });
    i.addEventListener('load', () => { i.style.visibility = ''; });
    box.append(i);
    if (io) io.observe(i);
    return box;
  }
  function drop(av) {
    checked.delete(av);
    mem.delete(av);
    IDB.del(key(av)).catch(() => {});
  }
  return { node, drop };
})();
function bunSay(text, style = {}) {
  const d = doc.createElement('div');
  d.className = 'xfw-say';
  Object.assign(d.style, { fontSize: '0.85em', ...style });
  d.append(bunIcon(), doc.createTextNode(text));
  return d;
}
// ==========================================================
//  玩后感用的小零件（角色卡页和陪伴页的手账都用）
// ==========================================================
// 心情：先用 emoji 占位，等兔头小表情画好放进 assets/moods/<id>.png 再把 img 打开
// 只显示表情、不写字：一个表情能表达好几种意思，看用的人怎么理解（n 只是给读屏和自己认的名字，按表情的样子起）
const MOODS = [
  { id: 'hooked', n: '冒爱心', e: '😍' },
  { id: 'flutter', n: '捧脸', e: '🥰' },
  { id: 'ship', n: '流鼻血', e: '🤤' },
  { id: 'stab', n: '面条泪', e: '😭' },
  { id: 'pity', n: '咬手帕', e: '🥺' },
  { id: 'lol', n: '笑出泪', e: '🤣' },
  { id: 'cool', n: '叉腰', e: '😎' },
  { id: 'shock', n: '瞪大眼', e: '😲' },
  { id: 'meh', n: '黑线', e: '😑' },
  { id: 'mad', n: '生气', e: '😠' },
];
const MOOD_IMG = new Set(MOODS.map((m) => m.id)); // 有图的心情 id（兔头小表情：香菜大王 & g老师）
const moodById = (id) => MOODS.find((m) => m.id === id) || null;
const moodRank = (id) => { const i = MOODS.findIndex((m) => m.id === id); return i < 0 ? 999 : i; };
function moodIcon(id) {
  const m = moodById(id);
  if (m && MOOD_IMG.has(id)) {
    const i = doc.createElement('img');
    i.src = new URL(`assets/moods/${id}.png`, EXT_URL).href;
    i.alt = '';
    Object.assign(i.style, { width: '1.5em', height: '1.5em', verticalAlign: '-0.38em', marginRight: '0.2em', objectFit: 'contain', display: 'inline-block' });
    return i;
  }
  const s = doc.createElement('span');
  s.textContent = m ? m.e : '';
  s.style.marginRight = m ? '0.2em' : '0';
  return s;
}
// 心情小标签（自己加的心情是文字，没有表情）
function moodTag(id, on, onClick, extra = {}) {
  const m = moodById(id);
  const s = doc.createElement('span');
  s.className = 'xfw-mood' + (on ? ' on' : '');
  Object.assign(s.style, {
    display: 'inline-flex', alignItems: 'center', fontSize: '0.8em', padding: '2px 9px', borderRadius: '999px', whiteSpace: 'nowrap', flexShrink: '0',
    border: `1px ${on ? 'solid' : 'dashed'} var(--SmartThemeBorderColor, #666)`, cursor: onClick ? 'pointer' : 'default', userSelect: 'none',
    background: on && onClick ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent', color: on && onClick ? 'var(--wbm-on-accent, #fff)' : 'inherit', ...extra,
  });
  // 表情心情只放表情；自己加的心情是文字
  if (m) {
    const ic = moodIcon(id);
    ic.style.marginRight = '0';
    s.append(ic);
    s.title = m.n;
    s.setAttribute('aria-label', m.n);
    Object.assign(s.style, { fontSize: `calc(${extra.fontSize || '0.8em'} * 1.35)`, padding: extra.padding || '1px 7px', lineHeight: '1.3' });
  } else s.append(doc.createTextNode(String(id).replace(/^my:/, '')));
  if (onClick) s.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(); });
  return s;
}
// 星星：可以是 3.5 这样的半颗；给了 pick 就能点（点同一颗 = 不打分）
const STAR_ON = '#d9a21b';
function starsEl(v, { size = '1em', pick = null, gap = '1px' } = {}) {
  const w = doc.createElement('span');
  w.className = 'xfw-stars';
  Object.assign(w.style, { display: 'inline-flex', gap, fontSize: size, lineHeight: '1', whiteSpace: 'nowrap', flexShrink: '0', verticalAlign: 'middle' });
  const val = Math.max(0, Math.min(5, Number(v) || 0));
  for (let i = 1; i <= 5; i++) {
    const s = doc.createElement('span');
    s.textContent = '★';
    if (val >= i) s.style.color = STAR_ON;
    else if (val >= i - 0.5) Object.assign(s.style, { background: `linear-gradient(90deg, ${STAR_ON} 50%, rgba(127,127,127,0.32) 50%)`, webkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' });
    else s.style.color = 'rgba(127,127,127,0.32)';
    if (pick) {
      s.style.cursor = 'pointer';
      s.style.padding = '0 2px';
      s.addEventListener('click', (ev) => { ev.stopPropagation(); pick(val === i ? 0 : i); });
    }
    w.append(s);
  }
  return w;
}
const starNum = (v) => (Number(v) || 0).toFixed(Number(v) % 1 ? 1 : 0);
// 写的时候正在用的模型和预设（记在玩后感里，以后翻回来知道那次是怎么玩的）
function nowModelPreset() {
  const c = ctx();
  let model = '';
  let preset = '';
  try {
    if (!c.mainApi || c.mainApi === 'openai') {
      model = String(c.getChatCompletionModel?.() || '');
      preset = String(c.getPresetManager?.('openai')?.getSelectedPresetName?.() || c.chatCompletionSettings?.preset_settings_openai || '');
    } else {
      model = String(c.onlineStatus && c.onlineStatus !== 'no_connection' ? c.onlineStatus : '');
      preset = String(c.getPresetManager?.()?.getSelectedPresetName?.() || '');
    }
  } catch (e) { /* 读不到就不记 */ }
  return { model: model.slice(0, 60), preset: preset.slice(0, 60) };
}
function asEmpty(node) {
  node.classList.add('xfw-empty');
  return node;
}
function img(src, size) {
  return el('img', {
    src, loading: 'lazy', alt: '',
    style: { width: size, height: size, objectFit: 'cover', borderRadius: '10px', flexShrink: '0',
      border: '1px solid var(--SmartThemeBorderColor, #555)' },
  });
}

// ---------- 面板外壳 ----------
let overlay = null;
function closePanel() {
  if (overlay) {
    if (overlay.__cleanup) overlay.__cleanup();
    overlay.remove();
  }
  overlay = null;
  Hub.panes = {};
  Hub.mounted = {};
  Hub.tabs = {};
  Hub.active = null;
  Hub.nav = 'now';
  Hub.from = {};
  Hub.backs = {};
  Hub.jumped = {};
  Hub.note = null;
  Hub.noteP = null;
  Hub.roomNote = null;
  if (typeof Shell !== 'undefined') Shell.sync();
}
function applyTheme(mode) {
  if (!overlay) return;
  const skin = skinOf(mode);
  const pal = skin ? Skins.palette(skin) : THEMES[mode] || overlay.__synced;
  for (const v of THEME_VARS) {
    if (pal[v]) overlay.style.setProperty(v, pal[v]);
    else overlay.style.removeProperty(v);
  }
  overlay.dataset.wbmTheme = skin ? 'skin' : mode;
  overlay.style.colorScheme = skin ? (Skins.isLight(skin.colors?.bg) ? 'light' : 'dark') : mode === 'day' ? 'light' : mode === 'night' ? 'dark' : '';
  // 红白黑 / 夜间 / 皮肤用清爽的黑体（皮肤可以自己指定字体）；跟随美化时用美化自己的字体
  const font = skin ? skin.font || SANS : THEMES[mode] ? SANS : overlay.__font;
  overlay.style.fontFamily = font;
  overlay.style.setProperty('--mainFontFamily', font);
  Skins.paint(skin);
  syncPad();
}
// 「★ 跟随酒馆美化」用的颜色：从酒馆页面上读当前美化的颜色和字体
function readSynced() {
  const bodyStyle = P.getComputedStyle(doc.body);
  overlay.__synced = { '--wbm-on-accent': '#ffffff' };
  for (const v of THEME_VARS) {
    const val = bodyStyle.getPropertyValue(v).trim();
    if (val) overlay.__synced[v] = val;
  }
  overlay.__font = bodyStyle.fontFamily;
  return bodyStyle;
}
// 在「美化」页签换了美化以后，跟随模式下面板也跟着换色
function resyncTheme() {
  if (!overlay) return;
  readSynced();
  applyTheme(loadTheme());
}
function buildShell() {
  // 挂在 <html> 上而不是 <body> 上：有些美化主题会给 body 加缩放或变形，会把面板顶出屏幕
  overlay = el('div', {
    id: 'xfw-root',
    className: 'wbm-root',
    style: {
      position: 'fixed', top: '0', left: '0', width: '100%', height: '100%', zIndex: '99999',
      background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      overflowY: 'auto', boxSizing: 'border-box', padding: '6px',
      paddingTop: 'max(6px, env(safe-area-inset-top))', paddingBottom: 'max(6px, env(safe-area-inset-bottom))',
    },
    onclick: (ev) => { if (ev.target === overlay) closePanel(); },
  });
  const bodyStyle = readSynced();
  overlay.append(el('style', { textContent: THEME_CSS }));
  overlay.style.fontSize = bodyStyle.fontSize;
  overlay.style.color = bodyStyle.color;
  applyTheme(loadTheme());

  const card = el('div', {
    className: 'wbm-card',
    style: {
      width: 'min(500px, 100%)', height: 'min(1000px, 100%)', margin: 'auto', display: 'flex', flexDirection: 'column', position: 'relative',
      borderRadius: '14px', boxSizing: 'border-box', flexShrink: '0', overflow: 'hidden',
      background: 'var(--SmartThemeBlurTintColor, #222)', color: 'var(--SmartThemeBodyColor, #eee)',
      border: '1px solid var(--SmartThemeBorderColor, #555)', boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
      backdropFilter: 'blur(var(--SmartThemeBlurStrength, 8px))',
    },
  });
  overlay.append(card);
  doc.documentElement.append(overlay);
  Feel.play(card, [{ opacity: 0, transform: 'translateY(26px) scale(0.98)' }, { opacity: 1, offset: 0.4 }, { opacity: 1, transform: 'none' }], 460);

  // 按手机上真正可见的区域摆放（地址栏、输入法弹出时也能完整显示）
  const vv = P.visualViewport;
  const fit = () => {
    if (!overlay || !vv) return;
    overlay.style.top = vv.offsetTop + 'px';
    overlay.style.left = vv.offsetLeft + 'px';
    overlay.style.width = vv.width + 'px';
    overlay.style.height = vv.height + 'px';
  };
  fit();
  if (vv) {
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    overlay.__cleanup = () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
    };
  }
  return card;
}
function paintThemeButtons() {
  const mode = loadTheme();
  overlay?.querySelectorAll('.xfw-theme').forEach((b) => {
    b.title = `外观设置（现在：${modeName(mode)}）`;
  });
}
// 右上角的设置按钮：打开「外观」页（换工作台皮肤）
function themeButton() {
  const b = btn('', () => openSettings(), { padding: '4px 8px', minWidth: '34px', boxSizing: 'border-box', textAlign: 'center' });
  b.classList.add('xfw-theme');
  b.append(el('i', { className: 'fa-solid fa-gear' }));
  b.title = '设置';
  return b;
}
async function openSettings() {
  if (!overlay || !Hub.panes.settings) return;
  if (Hub.active !== 'settings') Hub.settingsFrom = Hub.active || 'now';
  const from = Hub.settingsFrom;
  selectTab('settings');
  Hub.mounted.settings = true;
  await renderSafe('settings', Hub.panes.settings, (pane) => MODS.settings(pane, () => showTab(from)));
}
// 每一页顶上的一行：‹ 返回 / 标题 / 页面自己的按钮 / ☀ / ✕
function wbHeader(container, titleText, backFn, extra) {
  const at = container.dataset?.k || container.closest?.('.xfw-pane')?.dataset.k;
  if (!backFn && SUBS.some(([k]) => k === at)) backFn = () => (Hub.backs[at] ? Hub.backs[at]() : showTab(Hub.from[at] || 'tidy'));
  container.append(
    el('div', { className: 'xfw-head', style: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: '0' } }, [
      backFn ? btn('‹ 返回', backFn, { padding: '4px 10px' }) : null,
      el('span', { className: 'xfw-titleimg' }),
      el('b', {
        style: { fontSize: '1.1em', flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, [].concat(titleText)),
      extra || null,
      updateButton(),
      themeButton(),
      btn('✕', closePanel, { padding: '4px 8px', minWidth: '34px', boxSizing: 'border-box', textAlign: 'center' }),
    ]),
  );
  paintThemeButtons();
  paintUpdate();
}

// ---------- 页签与跳转 ----------
// 底栏按「想做什么」分：今天 · 挑卡 · 小兔 · 手账 · 整理。人设、世界书、预设、美化是「整理」里面的页
const TABS = [
  ['now', '今天', 'home'],
  ['cards', '挑卡', 'moon'],
  ['house', '小兔', ''],
  ['diary', '手账', 'diary'],
  ['tidy', '整理', 'box'],
];
const SUBS = [
  ['personas', '人设', 'user'],
  ['books', '世界书', 'book'],
  ['presets', '预设', 'slide'],
  ['looks', '美化', 'brush'],
];
// nav：底栏亮着哪一个；from：里面的页是从哪个底栏页进来的；jumped：这一页现在是从别处跳进来的样子，再点底栏要重新画
const Hub = { panes: {}, mounted: {}, tabs: {}, active: null, nav: 'now', from: {}, backs: {}, jumped: {}, note: null };
const bookMark = (n) => (/^《.*》$/.test(String(n || '').trim()) ? String(n).trim() : `《${n}》`); // 卡名自己带书名号的不再套一层
const MODS = {}; // 各页签的 mount(pane)，在下面各自的模块里登记

async function renderSafe(key, pane, fn) {
  try {
    await fn(pane);
  } catch (e) {
    console.error('[工作台]', key, e);
    pane.innerHTML = '';
    wbHeader(pane, [...TABS, ...SUBS].find((t) => t[0] === key)?.[1] || (key === 'settings' ? '外观' : '工作台'));
    pane.append(muted('这一页出错了：' + errText(e), { padding: '8px 2px' }));
    pane.append(muted('其他页签不受影响，可以先用着；把这句话截图给我就能修。', { padding: '0 2px' }));
  }
}
function selectTab(key, nav) {
  Hub.active = key;
  if (nav) Hub.nav = nav;
  else if (Hub.tabs[key] && !Hub.jumped[key]) Hub.nav = key;
  if (Hub.stage) Hub.stage.dataset.tab = key; // 皮肤可以按页签换装饰：.xfw-stage[data-tab="now"]
  for (const [k, pane] of Object.entries(Hub.panes)) pane.style.display = k === key ? 'flex' : 'none';
  for (const [k, t] of Object.entries(Hub.tabs)) t.classList.toggle('on', k === Hub.nav);
}
// 切到某一页；「今天」「整理」每次都重新读，别的页保留离开时的样子
// 滚动条贴到面板最右边：每页的滚动区往右伸出去，伸的距离 = 外框右边的留白（皮肤可能改过，读实际的）
function syncPad() {
  const st = Hub.stage;
  if (!st || !st.isConnected) return;
  st.style.setProperty('--xfw-padr', P.getComputedStyle(st).paddingRight || '14px');
}
async function showTab(key, { fresh = false, from = '' } = {}) {
  syncPad();
  if (!overlay) return;
  const isNav = !!Hub.tabs[key];
  if (!isNav && key !== 'settings') {
    Hub.from[key] = from || Hub.from[key] || 'tidy';
    delete Hub.backs[key];
  }
  selectTab(key, isNav ? key : Hub.from[key]);
  paintMail();
  if (key === 'now' || key === 'tidy' || fresh || Hub.jumped[key] || !Hub.mounted[key]) {
    Hub.mounted[key] = true;
    Hub.jumped[key] = false;
    await renderSafe(key, Hub.panes[key], (pane) => MODS[key](pane));
  }
}
// 底栏的小兔：有没拆的信就亮一个小红点
function paintMail() {
  const dot = Hub.tabs.house?.querySelector('.xfw-dot');
  if (!dot) return;
  let n = 0;
  try {
    n = Cards.letters?.unread() || 0;
  } catch (e) { /* 读不到就不亮 */ }
  dot.classList.toggle('on', n > 0);
}
// 跳到别的页签里某一页；返回时先把那个页签放回首页，再回到原来那页
const scrollOf = (pane) => pane?.querySelector('div[style*="overflow-y: auto"]');
async function jumpTo(key, render, back) {
  if (!overlay) return;
  const from = Hub.active;
  const y = scrollOf(Hub.panes[from])?.scrollTop || 0; // 记下原来那页滚到哪了，回来时接着看
  selectTab(key, Hub.nav);
  Hub.mounted[key] = true;
  Hub.jumped[key] = true;
  const goBack = async () => {
    Hub.mounted[key] = false;
    Hub.jumped[key] = false;
    delete Hub.backs[key];
    await back();
    const box = scrollOf(Hub.panes[from]);
    if (box) box.scrollTop = y;
  };
  await renderSafe(key, Hub.panes[key], (pane) => render(pane, goBack));
}
const jumpCard = (avatar, back) => jumpTo('cards', (pane, b) => Cards.profile(pane, avatar, b), back);
const jumpPersona = (avatar, back) => jumpTo('personas', (pane, b) => Personas.detail(pane, avatar, b), back);
const jumpBook = (name, back) => jumpTo('books', (pane, b) => Books.openBook(pane, name, b), back);

function buildWorkbench() {
  const card = buildShell();
  const stage = el('div', { className: 'xfw-stage' });
  const bar = el('div', { className: 'xfw-tabs' });
  const addPane = (key) => {
    const pane = el('div', { className: 'xfw-pane', style: { display: 'none' } });
    pane.dataset.k = key;
    stage.append(pane);
    Hub.panes[key] = pane;
  };
  for (const [key, label, icon] of TABS) {
    addPane(key);
    const tab = el('div', {
      className: 'xfw-tab',
      onclick: () => {
        // 再点一次当前页签：回到这个页签的首页
        showTab(key, { fresh: Hub.active === key });
      },
    }, key === 'house'
      ? [el('span', { className: 'xfw-bunnav' }, [el('span', { className: 'xfw-bunhead' }), el('span', { className: 'xfw-dot' })])]
      : [ico(icon), el('span', { className: 'xfw-tabimg' }), el('span', { textContent: label })]);
    tab.dataset.k = key;
    tab.setAttribute('role', 'button');
    tab.setAttribute('aria-label', label);
    bar.append(tab);
    Hub.tabs[key] = tab;
  }
  for (const [key] of SUBS) addPane(key);
  const sp = el('div', { className: 'xfw-pane', style: { display: 'none' } });
  sp.dataset.k = 'settings';
  stage.append(sp);
  Hub.panes.settings = sp;
  card.append(stage, bar);
  Hub.stage = stage;
}
async function openPanel() {
  await Promise.race([Skins.load(), new Promise((r) => setTimeout(r, 1500))]);
  closePanel();
  buildWorkbench();
  Shell.learn();
  // 顺便悄悄查一下有没有新版本（半小时内查过就不再查）
  if (Upd.state !== 'available' && Upd.state !== 'reload' && Date.now() - Upd.checkedAt > CHECK_EVERY) checkUpdate();
  await showTab('now');
}

// 三个页签各自独立：某一个出错，不影响其他几个
function safeModule(label, factory) {
  try {
    return factory();
  } catch (e) {
    console.error('[工作台] 模块加载失败', label, e);
    const fail = async (pane) => {
      pane.innerHTML = '';
      wbHeader(pane, label);
      pane.append(muted('这一页没加载起来：' + errText(e), { padding: '8px 2px' }));
    };
    return { mount: fail, profile: fail, detail: fail, openBook: fail, failed: true };
  }
}

// ==========================================================
//  页签：角色卡（原「角色卡管理」）
// ==========================================================
const Cards = safeModule('角色卡', () => {
  const STORE_KEY = 'card_manager_xf';
  const stUrl = (path) => new URL(path, doc.baseURI).href;
  function reqHeaders(opts) {
    const c = ctx();
    if (typeof c.getRequestHeaders === 'function') return c.getRequestHeaders(opts);
    return opts && opts.omitContentType ? {} : { 'Content-Type': 'application/json' };
  }

  // ---------- 角色卡数据 ----------
  const chars = () => ctx().characters || [];
  const charIndex = (avatar) => chars().findIndex((c) => c && c.avatar === avatar);
  const isFav = (c) => c.fav === true || c.fav === 'true' || c.data?.extensions?.fav === true;
  function cardList() {
    return chars()
      .map((c, i) =>
        c && c.avatar
          ? {
            idx: i, avatar: c.avatar, name: String(c.name ?? '').trim() || '（无名）', fav: isFav(c),
            last: Number(c.date_last_chat) || 0, added: addedAt(c), notes: String(c.data?.creator_notes || c.creatorcomment || ''),
          }
          : null,
      )
      .filter(Boolean);
  }
  function currentCardAvatar() {
    const c = ctx();
    if (c.groupId) return null;
    return c.characters?.[c.characterId]?.avatar || null;
  }
  function ago(ms) {
    if (!ms) return '还没聊过';
    const d = new Date(ms);
    const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days < 30) return `${days} 天前`;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  // 什么时候加进酒馆的：卡里的 create_date（导入时酒馆写的，和酒馆自己「最新」排序用的是同一个），
  // 读不出来再用文件时间。老卡的 create_date 是「2023-5-12 @14h 30m 12s 123ms」这种写法
  function addedAt(c) {
    const raw = c.create_date;
    if (typeof raw === 'number' && raw > 0) return raw;
    if (raw) {
      const s = String(raw).trim();
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m\s*(\d{1,2})s(?:\s*(\d{1,3})ms)?/.exec(s);
      if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +(m[7] || 0)).getTime();
      const t = Date.parse(s);
      if (!Number.isNaN(t)) return t;
    }
    return Number(c.date_added) || 0;
  }
  function addedText(ms) {
    if (!ms) return '';
    const s = ago(ms);
    return /\d$/.test(s) ? `${s} 添加` : `${s}添加`;
  }
  // 「最近添加」里按天分段用
  function dayLabel(ms) {
    if (!ms) return '不知道什么时候加的';
    const d = new Date(ms);
    const s = ago(ms);
    const md = `${d.getMonth() + 1}月${d.getDate()}日`;
    return s === '今天' || s === '昨天' ? `${s} · ${md}` : d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}年${md}`;
  }
  const dayKey = (ms) => (ms ? new Date(ms).toDateString() : '-');
  const fill = (s, name) => String(s || '').replace(/\{\{char\}\}/gi, name).replace(/\{\{user\}\}/gi, ctx().name1 || '你');

  // ---------- 分区：用的就是酒馆自己的标签 ----------
  const allTags = () => ctx().tags || [];
  const tagMap = () => ctx().tagMap || {};
  const tagById = (id) => allTags().find((t) => t.id === id);
  const cardTagIds = (avatar) => tagMap()[avatar] || [];
  function uuid() {
    try {
      if (P.crypto?.randomUUID) return P.crypto.randomUUID();
    } catch (e) { /* 非 https 时用下面的 */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
      const r = (Math.random() * 16) | 0;
      return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  async function refreshCharList() {
    try {
      const s = await stModule('script.js');
      s?.printCharactersDebounced?.();
    } catch (e) { /* 只影响原生列表的刷新 */ }
  }
  function findOrCreateTag(name) {
    const hit = allTags().find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (hit) return hit;
    const t = {
      id: uuid(), name, folder_type: 'NONE', filter_state: 'UNDEFINED',
      sort_order: Math.max(0, ...allTags().map((x) => Number(x.sort_order) || 0)) + 1,
      is_hidden_on_character_card: false, color: '', color2: '', create_date: Date.now(),
    };
    allTags().push(t);
    ctx().saveSettingsDebounced?.();
    return t;
  }
  async function setZone(avatar, tagId, on) {
    const tag = tagById(tagId);
    if (!tag) return;
    const m = await stModule('scripts/tags.js');
    if (on && typeof m?.addTagsToEntity === 'function') return m.addTagsToEntity(tag, avatar);
    if (!on && typeof m?.removeTagFromEntity === 'function') return m.removeTagFromEntity(tag, avatar);
    // 保底：直接改酒馆的标签表
    const map = tagMap();
    const list = (map[avatar] = map[avatar] || []);
    const i = list.indexOf(tagId);
    if (on && i < 0) list.push(tagId);
    if (!on && i >= 0) list.splice(i, 1);
    ctx().saveSettingsDebounced?.();
    await refreshCharList();
  }
  function deleteTagEverywhere(tagId) {
    const map = tagMap();
    for (const k of Object.keys(map)) map[k] = (map[k] || []).filter((x) => x !== tagId);
    const list = allTags();
    const i = list.findIndex((t) => t.id === tagId);
    if (i >= 0) list.splice(i, 1);
    ctx().saveSettingsDebounced?.();
    refreshCharList();
  }

  // ---------- 标签方案：几组标签（性向 / 规模 / 题材 / 元素），题材分大类小类 ----------
  // 方案里只记名字和对应的酒馆标签 id；酒馆标签等第一次贴到卡上才建，不会一下子多出一堆空标签
  const SEED_GROUPS = [
    ['sex', '性向', '#c25b7c', '', ['BG', 'BL', '限左', '限右', '全性向']],
    ['size', '规模', '#4f7fb8', '都不勾就是单人', ['多人卡', '大世界']],
    ['theme', '题材', '#4f8f5c', '分不出小类就只贴大类；贴小类会自动带上大类', [
      ['古风', ['江湖', '修真', '权谋', '宫斗', '宅斗', '种田', '志怪']],
      ['现代', ['校园', '娱乐圈', '职场', '商政', '高干', '豪门', '都市', '电竞', '刑侦']],
      ['近代', ['民国', '年代']],
      ['幻想', ['末世', '兽世', '快穿', '无限流', '星际', '西幻', '灵异', 'ABO']],
    ]],
    ['elem', '元素', '#b8862f', '', ['火葬场', '恨海情天', '破镜重圆', '青梅竹马', '先婚后爱', '强取豪夺', '追妻', '救赎', '双向暗恋', '相爱相杀',
      '替身', '重生', '穿越', '师徒', '年上', '年下', '病娇', '修罗场', '甜宠', '虐恋']],
  ];
  const mkItem = (x, nest) => (Array.isArray(x)
    ? { n: x[0], id: null, kids: x[1].map((k) => ({ n: k, id: null })) }
    : nest ? { n: x, id: null, kids: [] } : { n: x, id: null });
  const seedScheme = () => ({
    v: 1,
    groups: SEED_GROUPS.map(([id, name, color, note, items]) => ({ id, name, color, note, nest: id === 'theme', items: items.map((x) => mkItem(x, id === 'theme')) })),
  });
  const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const tagByName = (n) => allTags().find((t) => sameName(t.name, n));
  // 方案里每个词（大类、小类都算）：{ g, it, parent }
  function schemeEntries(sc) {
    const out = [];
    for (const g of sc.groups) {
      for (const it of g.items) {
        out.push({ g, it, parent: null });
        for (const k of it.kids || []) out.push({ g, it: k, parent: it });
      }
    }
    return out;
  }
  const findEntry = (sc, name) => schemeEntries(sc).find((e) => sameName(e.it.n, name));
  const schemeIdSet = (sc) => new Set(schemeEntries(sc).map((e) => e.it.id).filter(Boolean));
  // 把方案里的名字对上酒馆的标签（在酒馆里改了名，这边也跟着变）
  function resolveScheme(store) {
    let changed = false;
    if (!store.scheme || !Array.isArray(store.scheme.groups)) {
      store.scheme = seedScheme();
      changed = true;
    }
    for (const { it } of schemeEntries(store.scheme)) {
      const t = it.id ? tagById(it.id) : null;
      if (t) {
        if (t.name !== it.n) {
          it.n = t.name;
          changed = true;
        }
        continue;
      }
      const id = tagByName(it.n)?.id || null;
      if (id !== it.id) {
        it.id = id;
        changed = true;
      }
    }
    return changed;
  }
  const charAvatars = () => chars().map((c) => c && c.avatar).filter(Boolean);
  function tagCounts() {
    const m = new Map();
    const map = tagMap();
    for (const av of charAvatars()) for (const id of map[av] || []) m.set(id, (m.get(id) || 0) + 1);
    return m;
  }
  // 卡上有没有这个词（大类：自己或者任何一个小类贴着就算）
  const entryIds = (it) => [it.id, ...(it.kids || []).map((k) => k.id)].filter(Boolean);
  const hasItem = (avatar, it) => {
    const ids = cardTagIds(avatar);
    return entryIds(it).some((id) => ids.includes(id));
  };
  // 卡上贴着的方案标签（贴了小类就不再单独显示大类）
  function shownTagsOf(store, avatar) {
    const ids = cardTagIds(avatar);
    const out = [];
    for (const e of schemeEntries(store.scheme)) {
      if (!e.it.id || !ids.includes(e.it.id)) continue;
      if (!e.parent && (e.it.kids || []).some((k) => k.id && ids.includes(k.id))) continue;
      out.push(e);
    }
    return out;
  }
  const oldTagsOf = (store, avatar) => {
    const ids = schemeIdSet(store.scheme);
    return cardTagIds(avatar).filter((id) => !ids.has(id) && tagById(id));
  };
  const hasScheme = (store, avatar) => {
    const ids = schemeIdSet(store.scheme);
    return cardTagIds(avatar).some((id) => ids.has(id));
  };
  // 标签底色深就配白字，浅就配深色字
  function inkOn(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return '#ffffff';
    const v = parseInt(m[1], 16);
    const lum = (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
    return lum > 0.62 ? '#222222' : '#ffffff';
  }
  function paintTag(t, g) {
    if (!t || !g?.color) return false;
    if (t.color === g.color) return false;
    t.color = g.color;
    t.color2 = inkOn(g.color);
    return true;
  }
  // 贴上之前：酒馆里没有这个标签就建一个，颜色用这一组的
  function ensureTag(store, g, it) {
    let t = it.id ? tagById(it.id) : null;
    if (!t) {
      t = findOrCreateTag(String(it.n).trim());
      it.id = t.id;
      saveStore(store);
    }
    if (paintTag(t, g)) ctx().saveSettingsDebounced?.();
    return t;
  }
  async function putTag(avatar, id, on) {
    const has = cardTagIds(avatar).includes(id);
    if (has !== on) await setZone(avatar, id, on);
  }
  async function toggleItem(store, e, avatar) {
    const { g, it, parent } = e;
    if (hasItem(avatar, it)) {
      for (const id of entryIds(it)) await putTag(avatar, id, false);
      return false;
    }
    if (parent) await putTag(avatar, ensureTag(store, g, parent).id, true);
    await putTag(avatar, ensureTag(store, g, it).id, true);
    return true;
  }
  // 加新词：已经有同名的就直接用那个；酒馆里有同名的旧标签就把它收编进来
  function addToScheme(store, g, name, parent) {
    const n = String(name || '').trim();
    if (!n) return null;
    const ex = findEntry(store.scheme, n);
    if (ex) return ex;
    const it = { n, id: tagByName(n)?.id || null };
    if (parent) (parent.kids = parent.kids || []).push(it);
    else {
      if (g.nest) it.kids = [];
      g.items.push(it);
    }
    if (it.id && paintTag(tagById(it.id), g)) ctx().saveSettingsDebounced?.();
    saveStore(store);
    return { g, it, parent: parent || null };
  }
  // 快照：动大片标签之前存一份，「撤销」时把被撕掉的贴回去、被删的标签加回来（之后新贴的不受影响）
  function snapshot(store, what, withScheme) {
    const map = tagMap();
    const m = {};
    for (const av of charAvatars()) if ((map[av] || []).length) m[av] = [...map[av]];
    store.snap = { t: Date.now(), what, map: m, tags: allTags().map((t) => ({ ...t })), scheme: withScheme ? JSON.parse(JSON.stringify(store.scheme)) : null };
    saveStore(store);
  }
  async function undoSnap(store) {
    const sn = store.snap;
    if (!sn) return;
    const list = allTags();
    for (const t of sn.tags) if (!list.some((x) => x.id === t.id)) list.push({ ...t });
    const map = tagMap();
    for (const [av, ids] of Object.entries(sn.map)) {
      if (charIndex(av) < 0) continue;
      map[av] = [...new Set([...(map[av] || []), ...ids.filter((id) => list.some((t) => t.id === id))])];
    }
    if (sn.scheme) store.scheme = sn.scheme;
    store.snap = null;
    resolveScheme(store);
    saveStore(store);
    ctx().saveSettingsDebounced?.();
    await refreshCharList();
  }
  // 从卡上撕掉这些标签；不再被任何东西用到的，顺手从酒馆里删掉
  async function dropTags(store, ids) {
    const map = tagMap();
    for (const av of charAvatars()) if (map[av]) map[av] = map[av].filter((id) => !ids.includes(id));
    const still = new Set(Object.values(map).flat());
    const list = allTags();
    for (const id of ids) {
      if (still.has(id)) continue;
      const i = list.findIndex((t) => t.id === id);
      if (i >= 0) list.splice(i, 1);
    }
    store.zones = store.zones.filter((id) => !ids.includes(id));
    saveStore(store);
    ctx().saveSettingsDebounced?.();
    await refreshCharList();
  }
  // 旧标签并进方案里的某个词（贴着旧标签的卡改贴这个词，小类会带上大类）
  async function mergeOld(store, oldId, e) {
    const t = ensureTag(store, e.g, e.it);
    const pt = e.parent ? ensureTag(store, e.g, e.parent) : null;
    if (t.id === oldId) return 0;
    const map = tagMap();
    let n = 0;
    for (const av of charAvatars()) {
      const l = map[av];
      if (!l || !l.includes(oldId)) continue;
      const next = l.filter((x) => x !== oldId);
      if (!next.includes(t.id)) next.push(t.id);
      if (pt && !next.includes(pt.id)) next.push(pt.id);
      map[av] = next;
      n++;
    }
    await dropTags(store, [oldId]);
    return n;
  }

  // ---------- 收藏（在追）：和酒馆自己的收藏是同一个 ----------
  async function setFav(avatar, on) {
    const c = chars().find((x) => x.avatar === avatar);
    if (!c) throw new Error('找不到这张卡');
    const res = await P.fetch(stUrl('api/characters/merge-attributes'), {
      method: 'POST', headers: reqHeaders(),
      body: JSON.stringify({ name: c.name, avatar, data: { extensions: { fav: on } }, fav: on }),
    });
    if (!res.ok) throw new Error('保存失败 ' + res.status);
    c.fav = on;
    c.data = c.data || {};
    c.data.extensions = c.data.extensions || {};
    c.data.extensions.fav = on;
    if (currentCardAvatar() === avatar) {
      const box = doc.getElementById('fav_checkbox');
      if (box) box.checked = on;
      doc.getElementById('favorite_button')?.classList.toggle('fav_on', on);
    }
    try {
      const m = await stModule('scripts/RossAscends-mods.js');
      await m?.favsToHotswap?.();
    } catch (e) { /* 只影响收藏快捷栏的刷新 */ }
    await refreshCharList();
  }

  // ---------- 打开 / 改名 / 更新替换 / 换头像 ----------
  async function openCard(avatar, { keepPanel = false } = {}) {
    const idx = charIndex(avatar);
    if (idx < 0) throw new Error('找不到这张卡');
    if (!keepPanel) closePanel();
    await ctx().selectCharacterById(idx, { switchMenu: false });
  }
  // 改名、更新替换只能对当前打开的卡做：先打开它，再点酒馆自己「更多…」里的那一项
  async function runCharMenu(avatar, optionId) {
    await openCard(avatar);
    const dd = doc.getElementById('char-management-dropdown');
    const opt = doc.getElementById(optionId);
    if (!dd || !opt) throw new Error('找不到酒馆角色卡界面里的这个功能');
    opt.selected = true;
    const $ = P.jQuery || P.$;
    if ($) $(dd).trigger('change');
    else dd.dispatchEvent(new P.Event('change', { bubbles: true }));
  }
  const bust = {};
  async function changeCardAvatar(avatar, file) {
    await TH.updateCharacterWith(avatar, (c) => {
      c.avatar = file;
      return c;
    });
    try {
      await P.fetch(thumbUrl('avatar', avatar), { cache: 'reload' });
    } catch (e) { /* 缓存刷新失败也不要紧 */ }
    bust[avatar] = Date.now();
    Covers.drop(avatar);
  }
  function thumbUrl(type, file) {
    const c = ctx();
    let url = '';
    try {
      if (typeof c.getThumbnailUrl === 'function') url = c.getThumbnailUrl(type, file);
    } catch (e) { /* 用下面的地址 */ }
    if (!url) url = stUrl(`thumbnail?type=${type}&file=${encodeURIComponent(file)}`);
    if (bust[file] && !url.startsWith('data:')) url += (url.includes('?') ? '&' : '?') + 't=' + bust[file];
    return url;
  }

  // ---------- 世界书 / 人设联动 ----------
  async function worldNames() {
    try {
      if (hasTH('getWorldbookNames')) return (await TH.getWorldbookNames()) || [];
      if (hasTH('getLorebooks')) return (await TH.getLorebooks()) || [];
      const wi = await stModule('scripts/world-info.js');
      if (Array.isArray(wi?.world_names)) return [...wi.world_names];
    } catch (e) { /* 读不到就不显示 */ }
    return [];
  }
  // 一张卡绑的世界书：主世界书记在卡里，附加世界书记在酒馆设置的 charLore 里（按卡的文件名）
  const charaFile = (avatar) => String(avatar).replace(/\.[^/.]+$/, '');
  async function readCardBooks(avatar) {
    const c = chars().find((x) => x.avatar === avatar);
    if (!c) return null;
    const wi = await stModule('scripts/world-info.js');
    if (wi && wi.world_info) {
      const extra = (wi.world_info.charLore || []).find((e) => e.name === charaFile(avatar));
      return {
        primary: c.data?.extensions?.world || null,
        additional: Array.isArray(extra?.extraBooks) ? [...extra.extraBooks] : [],
      };
    }
    if (hasTH('getCharWorldbookNames')) return await TH.getCharWorldbookNames(avatar);
    return null;
  }
  async function bindCardBooks(avatar, next) {
    const isCur = currentCardAvatar() === avatar;
    // 当前打开的卡：交给酒馆助手，它会连酒馆角色卡界面上的世界书按钮一起改
    if (isCur && hasTH('rebindCharWorldbooks')) return TH.rebindCharWorldbooks('current', next);
    const c = chars().find((x) => x.avatar === avatar);
    if (!c) throw new Error('找不到这张卡');
    const wi = await stModule('scripts/world-info.js');
    if (!wi || !wi.world_info) throw new Error('读不到酒馆的世界书设置');
    // 主世界书：直接改卡文件（酒馆自己给世界书改名时也是这样改别的卡）
    const primary = next.primary || '';
    if ((c.data?.extensions?.world || '') !== primary) {
      const res = await P.fetch(stUrl('api/characters/merge-attributes'), {
        method: 'POST', headers: reqHeaders(),
        body: JSON.stringify({ avatar, data: { extensions: { world: primary } } }),
      });
      if (!res.ok) throw new Error('保存主世界书失败 ' + res.status);
      c.data = c.data || {};
      c.data.extensions = c.data.extensions || {};
      c.data.extensions.world = primary;
      if (isCur) {
        // 没有酒馆助手时的保底：把酒馆角色卡界面里的值也改掉，免得酒馆下次保存这张卡时又改回去
        const box = doc.getElementById('character_world');
        if (box) box.value = primary;
        try {
          wi.setWorldInfoButtonClass?.(undefined, !!primary);
        } catch (e) { /* 只影响按钮颜色 */ }
      }
    }
    // 附加世界书
    const books = [...new Set((next.additional || []).filter(Boolean))];
    const was = (wi.world_info.charLore || []).find((e) => e.name === charaFile(avatar))?.extraBooks || [];
    if (books.join('\n') === was.join('\n')) return; // 附加世界书没变，不用再存一遍
    if (typeof wi.charSetAuxWorlds === 'function') {
      wi.charSetAuxWorlds(charaFile(avatar), books);
    } else {
      const lore = Array.isArray(wi.world_info.charLore) ? wi.world_info.charLore : [];
      const i = lore.findIndex((e) => e.name === charaFile(avatar));
      if (!books.length) {
        if (i >= 0) lore.splice(i, 1);
      } else if (i < 0) lore.push({ name: charaFile(avatar), extraBooks: books });
      else lore[i] = { ...lore[i], extraBooks: books };
      Object.assign(wi.world_info, { charLore: lore });
      ctx().saveSettingsDebounced?.();
    }
  }
  function personasOfCard(avatar) {
    const store = ctx().extensionSettings?.persona_manager_xf;
    const pu = ctx().powerUserSettings;
    if (!store?.personas || !pu?.personas) return [];
    return Object.entries(store.personas)
      .filter(([a, info]) => a in pu.personas && (info.cards || []).some((r) => r.avatar === avatar))
      .map(([a]) => {
        const name = String(pu.personas[a] || '');
        const t = String(pu.persona_descriptions?.[a]?.title || '');
        return { avatar: a, name, title: t === name ? '' : t };
      });
  }

  // ---------- 自己的数据：分区清单、版本夹（存在酒馆设置里） ----------
  function loadStore() {
    const c = ctx();
    let s = c.extensionSettings?.[STORE_KEY];
    if (!s) {
      try {
        s = JSON.parse(P.localStorage.getItem(STORE_KEY));
      } catch (e) {
        s = null;
      }
    }
    s = s && typeof s === 'object' ? s : {};
    s.groups = Array.isArray(s.groups) ? s.groups : [];
    s.ignored = Array.isArray(s.ignored) ? s.ignored : [];
    if (!Array.isArray(s.zones)) s.zones = []; // 以前的「分区」，现在由标签方案代替，留着只为认出旧标签
    s.zones = s.zones.filter((id) => tagById(id));
    if (!s.ai || typeof s.ai !== 'object' || !s.ai.sug) s.ai = { sug: {}, mode: 'replace' };
    if (resolveScheme(s)) saveStore(s);
    return s;
  }
  function saveStore(s) {
    const c = ctx();
    if (c.extensionSettings && typeof c.saveSettingsDebounced === 'function') {
      c.extensionSettings[STORE_KEY] = s;
      c.saveSettingsDebounced();
    } else {
      try {
        P.localStorage.setItem(STORE_KEY, JSON.stringify(s));
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }
  }
  const groupOf = (store, avatar) => store.groups.find((g) => g.members.includes(avatar));

  // 版本：去掉 N+1、（改）、v2、汉化、末尾数字这类后缀后名字一样，就算同一张卡的不同版本
  function baseName(n) {
    return String(n)
      .normalize('NFKC')
      .replace(/[（(【[「『<《].*?[）)】\]」』>》]/g, '')
      .replace(/\b(v|ver|version)\s*\d+(\.\d+)*/gi, '')
      .replace(/n\s*\+\s*\d*/gi, '')
      .replace(/(重制版?|改版|修改版|魔改版?|汉化版?|新版|旧版|最新版|完整版|测试版|精简版|beta|alpha|副本|备份)/gi, '')
      .replace(/[\s·・_\-—~～.,，、|]+/g, '')
      .replace(/\d+$/g, '')
      .toLowerCase();
  }
  function versionSuggestions(store) {
    const map = new Map();
    for (const c of cardList()) {
      if (groupOf(store, c.avatar)) continue;
      const b = baseName(c.name);
      if (!b || store.ignored.includes(b)) continue;
      if (!map.has(b)) map.set(b, []);
      map.get(b).push(c);
    }
    return [...map.entries()]
      .filter(([, list]) => list.length >= 2)
      .map(([base, list]) => ({ base, list, name: [...list].sort((a, b) => a.name.length - b.name.length)[0].name }));
  }

  // 卡改名后头像文件名会变：把版本夹和人设管理里挂的卡一起改过来
  function onCharacterRenamed(oldAvatar, newAvatar) {
    if (!oldAvatar || !newAvatar || oldAvatar === newAvatar) return;
    Bind.rename(oldAvatar, newAvatar);
    const store = loadStore();
    let changed = false;
    for (const g of store.groups) {
      const i = g.members.indexOf(oldAvatar);
      if (i >= 0) {
        g.members[i] = newAvatar;
        changed = true;
      }
    }
    if (changed) saveStore(store);
    const ps = ctx().extensionSettings?.persona_manager_xf;
    const newName = chars().find((c) => c.avatar === newAvatar)?.name;
    if (ps?.personas) {
      let pc = false;
      for (const info of Object.values(ps.personas)) {
        for (const r of info.cards || []) {
          if (r.avatar === oldAvatar) {
            r.avatar = newAvatar;
            if (newName) r.name = newName;
            pc = true;
          }
        }
      }
      if (pc) ctx().saveSettingsDebounced?.();
    }
  }

  // ---------- 小工具 ----------
  function el(tag, props = {}, children = []) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'style') Object.assign(node.style, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  }
  function btn(text, onClick, extraStyle = {}) {
    return el('div', {
      className: 'menu_button', textContent: text, onclick: onClick,
      style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
    });
  }
  function chip(text, active, onClick, extra = {}) {
    return el('span', {
      textContent: text,
      onclick: (ev) => { ev.stopPropagation(); onClick && onClick(); },
      style: {
        fontSize: '0.8em', padding: '3px 9px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
        border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
        background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
        color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', opacity: active ? '1' : '0.8', ...extra,
      },
    });
  }
  const badge = (text) =>
    el('span', {
      textContent: text,
      style: { fontSize: '0.72em', padding: '1px 6px', borderRadius: '6px', flexShrink: '0', whiteSpace: 'nowrap',
        background: 'var(--SmartThemeQuoteColor, #c8885a)', color: 'var(--wbm-on-accent, #fff)' },
    });
  const muted = (text, extra = {}) => el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.6', ...extra } });
  const sectionTitle = (text) =>
    el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.7', padding: '10px 2px 4px', fontWeight: 'bold' } });
  function img(src, size) {
    return el('img', {
      src, loading: 'lazy', alt: '',
      style: { width: size, height: size, objectFit: 'cover', borderRadius: '8px', flexShrink: '0',
        border: '1px solid var(--SmartThemeBorderColor, #555)' },
    });
  }

  // 每页顶上一行用工作台共用的样式
  const header = (box, title, back, extra) => wbHeader(box, title, back, extra);
  const scrollBox = () =>
    el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column' } });
  const smallBtn = (text, onClick, extra = {}) =>
    btn(text, (ev) => { ev.stopPropagation(); onClick(); }, { padding: '3px 10px', fontSize: '0.85em', flexShrink: '0', ...extra });

  // ==========================================================
  //  首页：找卡、筛选、打开聊天
  // ==========================================================
  const SORTS = { recent: '最近聊过', added: '最近添加', name: '按名字' };
  const LOOK_KEY = 'xfw_card_look'; // 书架的样子：cover 封面 / list 列表
  const SORT_KEY = 'xfw_card_sort'; // 排序方式记在本机，下次打开还是这个
  // sel：选中的标签（i:词 = 方案里的词，t:id = 旧标签，fav = 在追，none = 没贴新标签）
  // mode：facet = 同一组里有一个就行、不同组都要有；and = 每个都要有
  const filterOpen = new Set(); // 筛选面板里展开了的组（这次打开酒馆期间记着）
  const LIST_PAGE = 60; // 角色卡列表一次排多少行
  const ui = { sel: new Set(), mode: 'facet', panel: false, oldOpen: false, sort: SORTS[lsGet(SORT_KEY, 'recent')] ? lsGet(SORT_KEY, 'recent') : 'recent', query: '', open: new Set(), group: '', look: lsGet(LOOK_KEY, 'cover') === 'list' ? 'list' : 'cover', tools: false, scroll: 0, need: 0 };

  async function mount(card) {
    card.innerHTML = '';
    if (!ctx().characters) {
      header(card, '角色卡');
      card.append(muted('读不到酒馆的角色卡数据，请把酒馆更新到新版本再试'));
      return;
    }
    ui.query = '';
    ui.group = '';
    ui.scroll = 0;
    showHome(card);
  }

  // 方案里的词：边框用这一组的颜色，选中时填满
  const sChip = (text, on, color, onClick, extra = {}) => chip(text, on, onClick, {
    fontSize: '0.85em', padding: '4px 11px', ...(color ? { borderColor: color } : {}), ...(on && color ? { background: color, color: inkOn(color) } : {}), ...extra,
  });
  const colorTag = (text, color, big) =>
    el('span', {
      textContent: text,
      style: { fontSize: big ? '0.8em' : '0.72em', padding: big ? '1px 8px' : '0 6px', borderRadius: '999px', whiteSpace: 'nowrap', flexShrink: '0',
        border: `1px solid ${color || 'var(--SmartThemeBorderColor, #666)'}`, color: color || 'inherit', opacity: color ? '1' : '0.75' },
    });
  const groupTitle = (g, extra) => el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', margin: '0 0 5px', flexWrap: 'wrap' } }, [
    el('span', { style: { width: '9px', height: '9px', borderRadius: '50%', background: g.color || 'var(--SmartThemeQuoteColor, #c8885a)', flexShrink: '0' } }),
    el('b', { textContent: g.name, style: { fontSize: '0.9em' } }),
    g.note ? el('span', { textContent: g.note, style: { fontSize: '0.75em', opacity: '0.6' } }) : null,
    extra || null,
  ]);
  // 「＋」：点一下变成小输入框，回车或点「好」加进去
  function addChip(label, onAdd) {
    const wrap = el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } });
    const reset = () => {
      wrap.innerHTML = '';
      wrap.append(chip(label, false, show, { fontSize: '0.85em', padding: '4px 10px', borderStyle: 'dashed', opacity: '0.8' }));
    };
    function show() {
      wrap.innerHTML = '';
      const inp = el('input', { className: 'text_pole', placeholder: '新词', style: { width: '6.5em', margin: '0', padding: '3px 9px', fontSize: '0.85em', borderRadius: '999px' } });
      const ok = async () => {
        const v = inp.value.trim();
        if (!v) return reset();
        await onAdd(v);
      };
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') ok();
        if (ev.key === 'Escape') reset();
      });
      wrap.append(inp, chip('好', true, ok, { fontSize: '0.85em', padding: '4px 10px' }), chip('×', false, reset, { fontSize: '0.85em', padding: '4px 8px' }));
      inp.focus();
    }
    reset();
    return wrap;
  }
  // 贴标签面板里哪几组是展开的（这次打开酒馆期间记着，换一张卡还是同样的展开状态）
  const pickerOpen = new Set();
  // 每组一个标题行：收起时后面跟着这组已经贴上的词，点标题展开 / 收起
  function foldHead(key, g, onTags, refresh, openSet = pickerOpen, emptyText = '没贴') {
    const open = openSet.has(key);
    return el('div', {
      className: 'pm-taghead',
      onclick: () => {
        if (open) openSet.delete(key);
        else openSet.add(key);
        refresh();
      },
      style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', padding: '4px 0', userSelect: 'none' },
    }, [
      el('span', { style: { width: '9px', height: '9px', borderRadius: '50%', background: g.color || 'var(--SmartThemeBorderColor, #888)', flexShrink: '0' } }),
      el('b', { textContent: g.name, style: { fontSize: '0.9em', flexShrink: '0' } }),
      el('div', { style: { flex: '1', minWidth: '0', display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' } },
        open
          ? [g.note ? el('span', { textContent: g.note, style: { fontSize: '0.75em', opacity: '0.6' } }) : null].filter(Boolean)
          : onTags.length ? onTags : [el('span', { textContent: emptyText, style: { fontSize: '0.75em', opacity: '0.45' } })]),
      el('span', { textContent: open ? '▴' : '▾', style: { fontSize: '0.8em', opacity: '0.6', flexShrink: '0' } }),
    ]);
  }
  // 贴标签：每组平时收起，点开以后点一下贴上、再点一下撕掉；「＋」随手加新词，加完直接贴上
  function tagPicker(store, avatar, refresh) {
    const sc = store.scheme;
    const wrap = el('div', { className: 'pm-tagpicker', style: { display: 'flex', flexDirection: 'column', gap: '4px' } });
    const toggle = async (e) => {
      try {
        await toggleItem(store, e, avatar);
      } catch (err) {
        toast('error', '没贴上：' + errText(err));
      }
      refresh();
    };
    const add = (g, parent) => async (name) => {
      const e = addToScheme(store, g, name, parent);
      if (!e) return;
      if (hasItem(avatar, e.it)) return refresh();
      await toggle(e);
    };
    const line = (kids) => el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, kids);
    const shown = shownTagsOf(store, avatar);
    for (const g of sc.groups) {
      const key = 'g:' + g.id;
      const head = foldHead(key, g, shown.filter((e) => e.g === g).map((e) => colorTag(e.it.n, g.color, true)), refresh);
      if (!pickerOpen.has(key)) {
        wrap.append(el('div', { className: 'pm-taggroup' }, [head]));
        continue;
      }
      const body = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '2px 0 4px 15px' } });
      if (g.nest) {
        for (const it of g.items) {
          body.append(line([
            sChip(it.n, hasItem(avatar, it), g.color, () => toggle({ g, it, parent: null }), { fontWeight: 'bold' }),
            el('span', { textContent: '›', style: { opacity: '0.35' } }),
            ...(it.kids || []).map((k) => sChip(k.n, hasItem(avatar, k), g.color, () => toggle({ g, it: k, parent: it }))),
            addChip('＋', add(g, it)),
          ]));
        }
        body.append(line([addChip('＋ 大类', add(g, null))]));
      } else {
        body.append(line([...g.items.map((it) => sChip(it.n, hasItem(avatar, it), g.color, () => toggle({ g, it, parent: null }))), addChip('＋', add(g, null))]));
      }
      wrap.append(el('div', { className: 'pm-taggroup' }, [head, body]));
    }
    const old = oldTagsOf(store, avatar);
    if (old.length) {
      const og = { name: '旧标签', color: '', note: '点一下从这张卡上撕掉' };
      const head = foldHead('old', og, old.map((id) => colorTag(tagById(id)?.name || '?', null, true)), refresh);
      wrap.append(el('div', { className: 'pm-taggroup' }, [
        head,
        pickerOpen.has('old') ? el('div', { style: { padding: '2px 0 4px 15px' } }, [line(old.map((id) => chip(`${tagById(id)?.name || '?'} ×`, false, async () => {
          await putTag(avatar, id, false);
          refresh();
        }, { fontSize: '0.85em', padding: '4px 10px', opacity: '0.75', borderStyle: 'dashed' })))]) : null,
      ]));
    }
    return wrap;
  }
  // 上面三格：抽卡 / 问小兔 / 给灵感，各进各的页；下面就是书架
  function pickTiles(card) {
    const go = (mode, sub) => () => {
      gacha.mode = mode;
      if (sub) gacha.sub = sub;
      gacha.from = '';
      showGacha(card);
    };
    const tile = (cls, kids, fn, label) => {
      const t = el('div', { className: 'xfw-pick' + cls, onclick: fn }, kids);
      t.setAttribute('role', 'button');
      t.setAttribute('aria-label', label);
      return t;
    };
    const bun = el('span', { className: 'xfw-bunhead', style: { width: '1.55em', height: '1.55em' } });
    const lamp = ico('bulb');
    Object.assign(lamp.style, { width: '1.5em', height: '1.5em' });
    return el('div', { className: 'xfw-picks' }, [
      tile(' big', [el('span', { className: 'xfw-fan' }, [el('span'), el('span', {}, [ico('moon')])]), el('b', { textContent: '抽卡' })], go('draw'), '抽卡'),
      tile('', [bun, el('b', { textContent: '问小兔' })], go('ai', 'pick'), '问小兔'),
      tile('', [lamp, el('b', { textContent: '给灵感' })], go('ai', 'muse'), '小兔给灵感'),
    ]);
  }
  function showHome(card) {
    card.innerHTML = '';
    sorterHome = null;
    const store = loadStore();
    header(card, '挑卡');
    const all = cardList();
    const curAv = currentCardAvatar();
    const box = scrollBox();
    box.classList.add('xfw-shelfbox');
    card.append(box);
    const picks = pickTiles(card);
    box.append(picks);
    const ib = importBar();
    if (ib) { ib.style.marginTop = '10px'; box.append(ib); }
    // 刚导入的卡：提醒一下可以让 AI 贴标签
    const fresh = lastImported.filter((av) => charIndex(av) >= 0 && !hasScheme(store, av));
    if (fresh.length) {
      box.append(el('div', {
        className: 'pm-freshbar',
        onclick: () => { aiRange = 'new'; showSorter(card, 'ai'); },
        style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 12px', borderRadius: '10px', cursor: 'pointer', flexShrink: '0', fontSize: '0.85em', marginTop: '10px',
          background: 'var(--xfw-soft, transparent)', border: '1px solid var(--SmartThemeBorderColor, #ccc)' },
      }, [
        el('span', { style: { flex: '1', minWidth: '0' } }, [bunIcon(), `刚搬进来 ${fresh.length} 张卡，要小兔帮忙贴标签吗？›`]),
        chip('×', false, () => { lastImported = []; showHome(card); }, { padding: '2px 8px', border: 'none' }),
      ]));
    }
    // 一行工具：找卡 · 筛选 · 排序和样子 · 导入
    const search = el('input', { className: 'text_pole', type: 'search', placeholder: `找一找这 ${all.length} 张卡`, value: ui.query });
    search.setAttribute('aria-label', '搜卡名、简介、作者备注、标签');
    const bar = el('div', { className: 'xfw-shelfbar' });
    const paintBar = () => {
      for (const x of [...bar.querySelectorAll('.xfw-icobtn')]) x.remove();
      bar.append(
        icoBtn('filter', '按标签筛', () => { ui.panel = !ui.panel; ui.tools = false; renderChips(); toBar(); }, { on: ui.panel, n: ui.sel.size }),
        icoBtn('sort', '排序和样子', () => { ui.tools = !ui.tools; ui.panel = false; renderChips(); toBar(); }, { on: ui.tools }),
        fileBtn('plus', '导入角色卡', cardAccept(), (fs) => importCards(card, fs)),
      );
    };
    bar.append(el('div', { className: 'xfw-find' }, [ico('search'), search]));
    box.append(bar);
    const chipRow = el('div', { className: 'pm-filter', style: { display: 'flex', flexDirection: 'column', gap: '6px', flexShrink: '0' } });
    box.append(chipRow);
    const shelf = el('div', { className: 'xfw-shelfbody', style: { flexShrink: '0' } });
    box.append(shelf);
    // 点开筛选、开始打字时，把工具行滑到最上面，书架整个露出来
    const toBar = () => {
      const y = chipRow.offsetTop - box.offsetTop - bar.offsetHeight;
      if (box.scrollTop < y && (ui.panel || ui.tools)) box.scrollTo({ top: y, behavior: 'smooth' });
    };

    const keyEntry = new Map(schemeEntries(store.scheme).map((e) => ['i:' + e.it.n, e]));
    const hasKey = (k, c) => {
      if (k === 'fav') return !!c.fav;
      if (k === 'none') return !hasScheme(store, c.avatar);
      if (k.startsWith('i:')) {
        const e = keyEntry.get(k);
        return !!e && hasItem(c.avatar, e.it);
      }
      if (k.startsWith('t:')) return cardTagIds(c.avatar).includes(k.slice(2));
      return false;
    };
    const facetOf = (k) => (k.startsWith('i:') ? 'g:' + keyEntry.get(k)?.g.id : k.startsWith('t:') ? 'old' : k);
    const facets = () => {
      const by = new Map();
      for (const k of ui.sel) {
        const f = facetOf(k);
        if (!by.has(f)) by.set(f, []);
        by.get(f).push(k);
      }
      return by;
    };
    const matchFilter = (c) => {
      if (!ui.sel.size) return true;
      if (ui.mode === 'and') return [...ui.sel].every((k) => hasKey(k, c));
      return [...facets().values()].every((ks) => ks.some((k) => hasKey(k, c)));
    };
    const S = sums(store);
    // 空格隔开的几个词都要搜到（比如「师尊 失忆」）；简介也算
    const matchQuery = (c, q) => {
      if (!q) return true;
      const zs = cardTagIds(c.avatar).map((id) => tagById(id)?.name || '').join(' ');
      const g = groupOf(store, c.avatar)?.name || '';
      const hay = [c.name, c.notes, zs, g, S[c.avatar] || ''].join('\n').toLowerCase();
      return q.split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
    };
    // 只在简介里搜到的：行里把简介那一句露出来，不然不知道为什么搜到它
    const sumHit = (c, q) => {
      if (!q || !S[c.avatar]) return '';
      const ws = q.split(/\s+/).filter(Boolean);
      const base = [c.name, c.notes, cardTagIds(c.avatar).map((id) => tagById(id)?.name || '').join(' ')].join('\n').toLowerCase();
      return ws.some((w) => !base.includes(w) && S[c.avatar].toLowerCase().includes(w)) ? S[c.avatar] : '';
    };
    const byName = (a, b) => a.name.localeCompare(b.name, 'zh');
    const sorters = {
      recent: (a, b) => b.last - a.last || b.added - a.added || byName(a, b),
      added: (a, b) => b.added - a.added || byName(a, b),
      name: byName,
    };

    // 标签筛选：平时什么都不占；选了标签就排成一行，点漏斗图标按组铺出所有用到的词
    function renderChips() {
      chipRow.innerHTML = '';
      for (const k of [...ui.sel]) {
        if (k.startsWith('i:') && !keyEntry.has(k)) ui.sel.delete(k);
        if (k.startsWith('t:') && !tagById(k.slice(2))) ui.sel.delete(k);
      }
      paintBar();
      const sm = { fontSize: '0.85em', padding: '4px 11px' };
      const label = (k) => (k === 'fav' ? '在追' : k === 'none' ? '没贴标签' : k.startsWith('i:') ? k.slice(2) : tagById(k.slice(2))?.name || '?');
      const colorOf = (k) => (k.startsWith('i:') ? keyEntry.get(k)?.g.color : null);
      const after = () => {
        ui.scroll = 0;
        ui.need = 0;
        render();
        renderChips();
      };
      const flip = (k) => {
        if (ui.sel.has(k)) ui.sel.delete(k);
        else ui.sel.add(k);
        after();
      };
      const sel = [...ui.sel];
      const fs = facets();
      const multi = fs.size > 1 && [...fs.values()].some((ks) => ks.length > 1);
      if (sel.length) chipRow.append(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', paddingBottom: '8px' } }, [
        ...sel.map((k) => sChip(`${label(k)} ×`, true, colorOf(k), () => flip(k), { padding: '4px 9px' })),
        multi ? chip(`${ui.mode === 'and' ? '每个都要有' : '同组有一个就行'} ⇄`, false, () => { ui.mode = ui.mode === 'and' ? 'facet' : 'and'; after(); }, sm) : null,
        muted(`${shownN} 张`),
        linkText('清除', () => { ui.sel.clear(); after(); }),
      ].filter(Boolean)));
      if (ui.tools) {
        const line = (k, kids) => el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, [el('span', { textContent: k, style: { fontSize: '0.82em', opacity: '0.55', width: '2.6em' } }), ...kids]);
        chipRow.append(el('div', { className: 'xfw-shelftools', style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '2px 0 12px' } }, [
          line('排序', Object.entries(SORTS).map(([k, t]) => chip(t, ui.sort === k, () => {
            ui.sort = k;
            lsSet(SORT_KEY, k);
            after();
          }, sm))),
          line('样子', [['cover', '封面'], ['list', '列表']].map(([k, t]) => chip(t, ui.look === k, () => {
            ui.look = k;
            lsSet(LOOK_KEY, k);
            after();
          }, sm))),
        ]));
      }
      if (!ui.panel) return;
      // 只铺出有卡在用的词（选中的也留着）
      const n = (pred) => all.filter(pred).length;
      const itemChip = (g, it, bold) => {
        const k = 'i:' + it.n;
        const cnt = n((c) => hasItem(c.avatar, it));
        if (!cnt && !ui.sel.has(k)) return null;
        return sChip(`${it.n} ${cnt}`, ui.sel.has(k), g.color, () => flip(k), bold ? { fontWeight: 'bold' } : {});
      };
      const wrapLine = (kids) => {
        const list = kids.filter(Boolean);
        return list.length ? el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, list) : null;
      };
      const parts = [wrapLine([
        sChip(`在追 ${n((c) => c.fav)}`, ui.sel.has('fav'), null, () => flip('fav')),
        sChip(`没贴标签 ${n((c) => !hasScheme(store, c.avatar))}`, ui.sel.has('none'), null, () => flip('none')),
      ])];
      for (const g of store.scheme.groups) {
        const lines = [];
        if (g.nest) {
          for (const it of g.items) {
            const head = itemChip(g, it, true);
            if (!head) continue; // 小类贴着的卡也算在大类里，大类是 0 就说明这一类都没有
            lines.push(wrapLine([head, el('span', { textContent: '›', style: { opacity: '0.35' } }), ...(it.kids || []).map((k) => itemChip(g, k))]));
          }
        } else {
          const l = wrapLine(g.items.map((it) => itemChip(g, it)));
          if (l) lines.push(l);
        }
        if (!lines.length) continue;
        // 这一组收起时，标题后面跟着这组选中的词
        const picked = [...ui.sel].filter((k) => k.startsWith('i:') && keyEntry.get(k)?.g === g).map((k) => colorTag(k.slice(2), g.color, true));
        const key = 'g:' + g.id;
        const head = foldHead(key, g, picked, renderChips, filterOpen, '没选');
        parts.push(el('div', { className: 'pm-taggroup' }, [
          head,
          filterOpen.has(key) ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '2px 0 4px 15px' } }, lines) : null,
        ]));
      }
      const scIds = schemeIdSet(store.scheme);
      const oldIds = [...new Set(all.flatMap((c) => cardTagIds(c.avatar)))].filter((id) => !scIds.has(id) && tagById(id));
      if (oldIds.length) {
        const og = { name: `旧标签（${oldIds.length}）`, color: '', note: '' };
        const picked = [...ui.sel].filter((k) => k.startsWith('t:')).map((k) => colorTag(tagById(k.slice(2))?.name || '?', null, true));
        parts.push(el('div', { className: 'pm-taggroup' }, [
          foldHead('old', og, picked, renderChips, filterOpen, '没选'),
          filterOpen.has('old') ? el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', padding: '2px 0 4px 15px' } },
            oldIds.map((id) => chip(`${tagById(id).name} ${n((c) => cardTagIds(c.avatar).includes(id))}`, ui.sel.has('t:' + id), () => flip('t:' + id), { ...sm, borderStyle: 'dashed' }))) : null,
        ]));
      }
      parts.push(el('div', { style: { textAlign: 'right' } }, [linkText('编辑标签方案 ›', () => sorterFrom(card, 'zone', () => showHome(card)))]));
      chipRow.append(el('div', {
        className: 'pm-filterpanel',
        style: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '10px 12px', marginBottom: '10px', borderRadius: '12px', background: 'var(--xfw-soft, transparent)', border: '1px solid var(--SmartThemeBorderColor, #666)', maxHeight: '42vh', overflowY: 'auto' },
      }, parts.filter(Boolean)));
    }

    const whenOf = (last, added) => (ui.sort === 'added' ? addedText(added) || ago(last) : ago(last));
    // 列表的一行：小封面、名字，下面一行淡淡的标签和时间
    function row(c, hit) {
      const on = shownTagsOf(store, c.avatar).map((e) => e.it.n);
      const names = on.length ? on : oldTagsOf(store, c.avatar).map((id) => tagById(id)?.name || '').filter(Boolean);
      return el('div', { className: 'pm-row xfw-line xfw-cardline', onclick: () => showProfile(card, c.avatar), style: { padding: '9px 0' } }, [
        Covers.node(c.avatar, c.name, thumbUrl('avatar', c.avatar), { width: '42px' }),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', minWidth: '0' } }, [
            el('span', { textContent: c.name, style: { fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
            c.fav ? (() => { const s2 = ico('star', true); Object.assign(s2.style, { width: '0.85em', height: '0.85em', color: STAR_ON }); return s2; })() : null,
          ]),
          el('div', { className: 'xfw-quiet', textContent: [names.slice(0, 3).join('、'), whenOf(c.last, c.added)].filter(Boolean).join(' · '), style: { marginTop: '4px' } }),
          hit ? el('div', { className: 'pm-sumhit', textContent: fill(hit, c.name), style: { fontSize: '0.78em', opacity: '0.75', lineHeight: '1.45', marginTop: '3px', display: '-webkit-box', WebkitLineClamp: '2', WebkitBoxOrient: 'vertical', overflow: 'hidden' } }) : null,
        ]),
        c.avatar === curAv ? el('span', { className: 'xfw-liner', textContent: '正在聊' }) : el('span', {
          className: 'xfw-linego', textContent: '打开',
          onclick: (ev) => {
            ev.stopPropagation();
            openCard(c.avatar).catch((e) => toast('error', '打开失败：' + errText(e)));
          },
        }),
      ]);
    }
    // 封面：只有图和名字，别的点进去看；在追的右上角一颗小星，正在聊的左下角写一声
    function book(c) {
      const cov = Covers.node(c.avatar, c.name, thumbUrl('avatar', c.avatar));
      if (c.fav) cov.append(el('span', { className: 'xfw-corner r' }, [ico('star', true)]));
      if (c.avatar === curAv) cov.append(el('span', { className: 'xfw-corner l', textContent: '正在聊' }));
      const b = el('div', { className: 'pm-row xfw-book' + (c.avatar === curAv ? ' now' : ''), onclick: () => showProfile(card, c.avatar) }, [cov, el('div', { className: 'xfw-bookname', textContent: c.name })]);
      b.setAttribute('role', 'button');
      b.setAttribute('aria-label', c.name);
      return b;
    }
    // 同一张卡的几个版本：叠成一摞，点开只看这几张
    const openGroup = (id) => {
      ui.group = id;
      ui.need = 0;
      render();
      box.scrollTop = 0;
    };
    function stack(g, members) {
      const c = members[0];
      const cov = Covers.node(c.avatar, g.name, thumbUrl('avatar', c.avatar));
      cov.append(el('span', { className: 'xfw-corner l', textContent: `${members.length} 个版本` }));
      return el('div', { className: 'pm-row xfw-book stack', onclick: () => openGroup(g.id) }, [cov, el('div', { className: 'xfw-bookname', textContent: g.name })]);
    }
    const stackRow = (g, members) => el('div', { className: 'pm-row xfw-line xfw-cardline', onclick: () => openGroup(g.id), style: { padding: '9px 0' } }, [
      Covers.node(members[0].avatar, g.name, thumbUrl('avatar', members[0].avatar), { width: '42px' }),
      el('div', { style: { flex: '1', minWidth: '0' } }, [
        el('div', { textContent: g.name, style: { fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
        el('div', { className: 'xfw-quiet', textContent: `${members.length} 个版本 · ${whenOf(Math.max(...members.map((m) => m.last)), Math.max(...members.map((m) => m.added)))}`, style: { marginTop: '4px' } }),
      ]),
      el('span', { className: 'xfw-liner', textContent: '›' }),
    ]);

    let shownN = all.length;
    function render() {
      shelf.innerHTML = '';
      const q = ui.query.trim().toLowerCase();
      picks.style.display = q || ui.group ? 'none' : '';
      const group = ui.group && !q ? store.groups.find((g) => g.id === ui.group) : null;
      if (!group) ui.group = '';
      const asList = ui.look === 'list' || !!q; // 搜的时候排成一行行：能看见是哪里对上的
      shelf.className = 'xfw-shelfbody' + (asList ? '' : ' xfw-shelf');
      const list = all.filter((c) => (group ? group.members.includes(c.avatar) : matchFilter(c) && matchQuery(c, q))).sort(sorters[ui.sort] || sorters.recent);
      shownN = list.length;
      if (group) shelf.append(el('div', { className: 'xfw-crumb', style: { display: 'flex', alignItems: 'baseline', gap: '10px' } }, [
        linkText('‹ 书架', () => { ui.group = ''; render(); }),
        el('b', { textContent: group.name, style: { fontWeight: '600' } }),
        muted(`${list.length} 个版本`),
      ]));
      // 先排好要显示的每一本：同一张卡的几个版本收成一摞，放在最前面那个版本的位置
      const entries = [];
      const shown = new Set();
      for (const c of list) {
        if (shown.has(c.avatar)) continue;
        const g = group || q ? null : groupOf(store, c.avatar);
        const members = g ? list.filter((x) => g.members.includes(x.avatar)) : [];
        if (members.length > 1) {
          members.forEach((m) => shown.add(m.avatar));
          entries.push({ g, members, added: c.added });
          continue;
        }
        shown.add(c.avatar);
        entries.push({ c, added: c.added });
      }
      // 按最近添加时：同一天加的卡放在一段里，段头写日期和张数（一次加了一批卡也好找）
      const byDay = ui.sort === 'added' && !q && !group;
      const dayCount = new Map();
      if (byDay) for (const e of entries) dayCount.set(dayKey(e.added), (dayCount.get(dayKey(e.added)) || 0) + (e.g ? e.members.length : 1));
      let lastDay = null;
      // 卡多的时候先排前面一批，滑到底再接着排（一下子排几百张手机会卡）
      let upto = 0;
      const tail = el('div', { className: 'pm-more', style: { textAlign: 'center', padding: '10px 0 4px', fontSize: '0.8em', opacity: '0.6', cursor: 'pointer' } });
      tail.onclick = () => more(LIST_PAGE);
      const more = (n) => {
        const end = Math.min(entries.length, upto + n);
        tail.remove();
        for (; upto < end; upto++) put(entries[upto]);
        ui.need = upto;
        if (upto < entries.length) {
          tail.textContent = `往下滑，还有 ${entries.length - upto} 本`;
          shelf.append(tail);
        }
      };
      loadMore = () => {
        if (upto < entries.length && box.scrollTop + box.clientHeight > box.scrollHeight - 700) more(LIST_PAGE);
      };
      const put = (e) => {
        if (byDay && dayKey(e.added) !== lastDay) {
          lastDay = dayKey(e.added);
          shelf.append(el('div', { className: 'xfw-day' }, [
            el('span', { textContent: dayLabel(e.added) }),
            el('b', { textContent: `${dayCount.get(lastDay)} 张` }),
          ]));
        }
        if (e.g) shelf.append(asList ? stackRow(e.g, e.members) : stack(e.g, e.members));
        else shelf.append(asList ? row(e.c, sumHit(e.c, q)) : book(e.c));
      };
      more(Math.max(LIST_PAGE, ui.need || 0));
      if (!list.length) shelf.append(asEmpty(bunSay(q || ui.sel.size ? '小兔没找到…换个词试试？' : '书架还空空的，点右边的 ＋ 搬几张卡进来吧', { padding: '8px 2px', opacity: '0.7' })));
    }
    let loadMore = () => {};

    search.addEventListener('input', () => {
      ui.query = search.value;
      ui.need = 0;
      ui.group = '';
      render();
      if (ui.query) box.scrollTop = 0;
    });
    box.addEventListener('scroll', () => {
      ui.scroll = box.scrollTop;
      loadMore();
    }, { passive: true });
    render();
    renderChips();
    box.scrollTop = ui.scroll;
  }

  // ---------- 查重：同名的卡，比一比设定和开场白是不是一模一样 ----------
  const textHash = (str) => {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return `${str.length}:${h}`;
  };
  const cardSig = (d) => textHash(['description', 'first_mes', 'personality', 'scenario', 'mes_example'].map((k) => String(d?.[k] || '').replace(/\s+/g, '')).join('|'));
  const normName = (n) => String(n || '').trim().toLowerCase();
  // 从导入的文件里读出卡名和内容（png 里的 chara / ccv3，或者 json）；读不出来的就不查
  function pngCardJson(buf) {
    const v = new DataView(buf);
    const latin = (u8) => { let t = ''; for (const x of u8) t += String.fromCharCode(x); return t; };
    let p = 8;
    let found = null;
    while (p + 12 <= v.byteLength) {
      const len = v.getUint32(p);
      const type = latin(new Uint8Array(buf, p + 4, 4));
      if (type === 'tEXt' && p + 8 + len <= v.byteLength) {
        const data = new Uint8Array(buf, p + 8, len);
        const z = data.indexOf(0);
        const key = latin(data.slice(0, z));
        if (key === 'ccv3' || (key === 'chara' && !found)) {
          const bin = atob(latin(data.slice(z + 1)));
          found = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
          if (key === 'ccv3') break;
        }
      }
      if (type === 'IEND') break;
      p += 12 + len;
    }
    return found;
  }
  async function fileCard(file) {
    try {
      const n = file.name.toLowerCase();
      let j = null;
      if (n.endsWith('.json')) j = JSON.parse(await file.text());
      else if (n.endsWith('.png')) j = pngCardJson(await file.arrayBuffer());
      const d = j?.data && typeof j.data === 'object' ? j.data : j;
      if (!d || !d.name) return null;
      const parts = cardParts(d);
      return { name: String(d.name), sig: parts.core, parts, full: partsKey(parts) };
    } catch (e) {
      return null;
    }
  }
  // 设定一样，不代表整张卡一样：作者更新时常常只改世界书、备选开场白、作者备注或者正则，这些也要分开比
  const PART_NAMES = { alt: '备选开场白', book: '世界书', notes: '作者备注 / 系统提示', regex: '正则' };
  const squash = (t) => String(t ?? '').replace(/\s+/g, '');
  function cardParts(d) {
    const ext = d?.extensions && typeof d.extensions === 'object' ? d.extensions : {};
    const book = Array.isArray(d?.character_book?.entries) ? d.character_book.entries : [];
    const rx = Array.isArray(ext.regex_scripts) ? ext.regex_scripts : [];
    const alt = Array.isArray(d?.alternate_greetings) ? d.alternate_greetings : [];
    return {
      core: cardSig(d),
      alt: textHash(alt.map(squash).join('|')),
      altN: alt.length,
      book: textHash(book.map((e) => [squash(e?.comment ?? e?.name), [].concat(e?.keys || e?.key || []).map(squash).sort().join(','), squash(e?.content)].join('~')).sort().join('|')),
      bookN: book.length,
      notes: textHash([d?.creator_notes ?? d?.creatorcomment, d?.system_prompt, d?.post_history_instructions].map(squash).join('|')),
      regex: textHash(rx.map((x) => [squash(x?.scriptName), squash(x?.findRegex), squash(x?.replaceString)].join('~')).sort().join('|')),
      rxN: rx.length,
    };
  }
  const partsKey = (p) => [p.core, p.alt, p.book, p.notes, p.regex].join('#');
  // 文件和酒馆里那张比，哪几块不一样（设定一样的前提下）
  function partDiff(a, b) {
    const out = [];
    if (a.book !== b.book) out.push({ k: 'book', t: a.bookN !== b.bookN ? `世界书（新文件 ${a.bookN} 条 · 原来的卡 ${b.bookN} 条）` : '世界书' });
    if (a.alt !== b.alt) out.push({ k: 'alt', t: a.altN !== b.altN ? `备选开场白（新文件 ${a.altN} 个 · 原来的卡 ${b.altN} 个）` : '备选开场白' });
    if (a.notes !== b.notes) out.push({ k: 'notes', t: PART_NAMES.notes });
    if (a.regex !== b.regex) out.push({ k: 'regex', t: a.rxN !== b.rxN ? `正则（新文件 ${a.rxN} 条 · 原来的卡 ${b.rxN} 条）` : '正则' });
    return out;
  }
  async function fullParts(avatar) {
    try {
      await ctx().unshallowCharacter?.(charIndex(avatar));
    } catch (e) { /* 读不到就用现有的 */ }
    const c = chars()[charIndex(avatar)];
    return c ? cardParts(c.data && typeof c.data === 'object' ? { ...c, ...c.data } : c) : null;
  }
  // 酒馆里某张卡的完整内容（列表里只有简要信息，要先读出来）
  async function fullSig(avatar) {
    try {
      await ctx().unshallowCharacter?.(charIndex(avatar));
    } catch (e) { /* 读不到就用现有的 */ }
    const c = chars()[charIndex(avatar)];
    return c ? cardSig(c.data && typeof c.data === 'object' ? { ...c, ...c.data } : c) : '';
  }
  async function checkFiles(files, onStep) {
    const out = [];
    for (const f of files) {
      onStep?.();
      const meta = await fileCard(f);
      const r = { file: f, meta, same: [], newer: [], similar: [] };
      if (meta) {
        for (const c of chars()) {
          if (!c?.avatar || normName(c.name) !== normName(meta.name)) continue;
          const p = await fullParts(c.avatar);
          if (!p || p.core !== meta.sig) r.similar.push(c.avatar);
          else {
            const diff = partDiff(meta.parts, p);
            if (diff.length) r.newer.push({ av: c.avatar, diff, world: cardWorld(chars()[charIndex(c.avatar)]) });
            else r.same.push(c.avatar);
          }
        }
      }
      out.push(r);
    }
    // 这一批里自己重复的
    const seen = new Map();
    for (const r of out) {
      if (!r.meta) continue;
      const k = normName(r.meta.name) + '|' + r.meta.full;
      if (seen.has(k)) r.twin = seen.get(k);
      else seen.set(k, r);
    }
    return out;
  }

  // 导入角色卡：先看看酒馆里有没有一样的；用的还是酒馆自己的导入，导完切到「按最近添加」，刚导入的那批排在最上面
  // 导入进度：检查 → 导入 → 完成，显示在角色卡列表上方（关掉面板也会接着导）
  let importState = null; // { stage: 'check' | 'import' | 'done', total, done, ok, fails: [{ name, why }], stop }
  let importCard = null;
  function importBar() {
    const s = importState;
    if (!s) return null;
    const label = s.stage === 'check' ? `小兔在检查 ${s.done} / ${s.total} 个文件…`
      : s.stage === 'import' ? `小兔在搬卡 ${s.done} / ${s.total}（搬好 ${s.ok}）…`
        : s.stage === 'lore' ? `小兔在搬卡里的世界书 ${s.done} / ${s.total}…`
        : `搬好啦：${s.ok} 张${s.fails.length ? `，${s.fails.length} 个没搬进来` : ''}`;
    const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
    return el('div', {
      className: 'pm-importbar',
      style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px', borderRadius: '10px', flexShrink: '0', fontSize: '0.85em',
        border: `1px dashed ${s.stage === 'done' && s.fails.length ? '#d6282f' : 'var(--SmartThemeQuoteColor, #c8885a)'}` },
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        el('span', { style: { flex: '1', minWidth: '0' } }, [bunIcon(), label]),
        s.stage === 'import' ? chip(s.stop ? '停下中…' : '停下', false, () => { s.stop = true; paintImportBar(); }) : null,
        s.stage === 'done' ? chip('×', false, () => { importState = null; paintImportBar(); }, { padding: '2px 8px' }) : null,
      ].filter(Boolean)),
      s.stage !== 'done' ? el('div', { style: { height: '6px', borderRadius: '999px', border: '1px solid var(--SmartThemeBorderColor, #666)', overflow: 'hidden' } }, [
        el('div', { style: { width: pct + '%', height: '100%', background: 'var(--SmartThemeQuoteColor, #c8885a)', transition: 'width .3s' } }),
      ]) : null,
      ...(s.stage === 'done' ? s.fails.slice(0, 6).map((f) => el('div', { textContent: `· ${f.name}：${f.why}`, style: { opacity: '0.8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } })) : []),
      s.stage === 'done' && s.fails.length > 6 ? muted(`……还有 ${s.fails.length - 6} 个`) : null,
    ].filter(Boolean));
  }
  function paintImportBar() {
    const card = importCard;
    if (!card || !card.isConnected) return;
    const old = card.querySelector('.pm-importbar');
    const nb = importBar();
    if (old && nb) old.replaceWith(nb);
    else if (old) old.remove();
    else if (nb && Hub.active === 'cards' && card.querySelector('.pm-filter')) showHome(card); // 在列表页但还没有这一条：重画一下
  }
  // 导入角色卡：先选文件、看看酒馆里有没有一样的，再一个个交给酒馆的导入接口（一次选几百个也行，有进度、有失败原因）
  const cardAccept = () => doc.getElementById('character_import_file')?.accept || '.png,.json,.charx,.byaf,.yaml,.yml';
  async function importCards(card, files) {
    if (importState && importState.stage !== 'done') return toast('info', '上一批还没搬完，等小兔搬完再选～');
    if (!files.length) return;
    importCard = card;
    importState = { stage: 'check', total: files.length, done: 0, ok: 0, fails: [] };
    if (card.isConnected && Hub.active === 'cards') showHome(card);
    let checked;
    try {
      checked = await checkFiles(files, () => {
        importState.done++;
        if (importState.done % 5 === 0 || importState.done === files.length) paintImportBar();
      });
    } catch (e) {
      checked = files.map((f) => ({ file: f, meta: null, same: [], newer: [], similar: [] })); // 检查出错就不查了，照常导
    }
    importState = null;
    if (checked.some((r) => r.same.length || r.newer?.length || r.similar.length || r.twin)) {
      if (card.isConnected) showImportCheck(card, checked);
      else runImport(card, checked.filter((r) => !(r.same.length || r.newer?.length || r.twin)).map((r) => r.file)); // 没人拿主意：一样的、更新版都先不动
    } else runImport(card, files);
  }
  // 有重复：列出来，一模一样的默认不导，同名但内容不同的默认照常导
  // 有同名的：只列要拿主意的那几个。一模一样的默认不导；同名但内容不一样的可以当新卡导入，也可以「更新」原来那张（聊天记录、标签都留着）
  function showImportCheck(card, checked) {
    card.innerHTML = '';
    header(card, '导入前看一眼', () => showHome(card));
    const box = scrollBox();
    box.style.gap = '10px';
    card.append(box);
    const ask = checked.filter((r) => r.twin || r.same.length || r.newer?.length || r.similar.length);
    const plain = checked.filter((r) => !ask.includes(r));
    // 默认：一模一样的不导；设定一样、只是世界书这些更新了的，更新原来那张（只有一张的时候）；内容不一样的当新卡
    const choice = new Map(ask.map((r) => [r, r.twin || r.same.length ? { mode: 'skip' }
      : r.newer?.length === 1 ? { mode: 'update', target: r.newer[0].av, lore: 'new' }
        : r.newer?.length ? { mode: 'skip' } : { mode: 'new' }]));
    const newerOf = (r, av) => (r.newer || []).find((x) => x.av === av);
    const go = el('div');
    const paintGo = () => {
      go.innerHTML = '';
      const vals = [...choice.values()];
      const nNew = plain.length + vals.filter((v) => v.mode === 'new').length;
      const nUp = vals.filter((v) => v.mode === 'update').length;
      const label = [nNew ? `导入 ${nNew} 张新卡` : '', nUp ? `更新 ${nUp} 张` : ''].filter(Boolean).join('，') || '一个都不导';
      go.append(btn(label, async () => {
        const items = [...plain.map((r) => r.file), ...ask.filter((r) => choice.get(r).mode !== 'skip').map((r) => {
          const v = choice.get(r);
          const nw = v.mode === 'update' ? newerOf(r, v.target) : null;
        return v.mode === 'update' ? { file: r.file, update: v.target, lore: nw?.diff.some((d) => d.k === 'book') ? v.lore || 'new' : '', world: nw?.world || '' } : r.file;
        })];
        if (!items.length) return showHome(card);
        if (nUp) {
          const names = ask.filter((r) => choice.get(r).mode === 'update').map((r) => `「${escHtml(chars()[charIndex(choice.get(r).target)]?.name || '')}」`).slice(0, 8).join('、');
          const ups = ask.filter((r) => choice.get(r).mode === 'update');
          const over = ups.filter((r) => choice.get(r).lore === 'over' && newerOf(r, choice.get(r).target)?.diff.some((d) => d.k === 'book')).length;
          const neu = ups.filter((r) => (choice.get(r).lore || 'new') === 'new' && newerOf(r, choice.get(r).target)?.diff.some((d) => d.k === 'book')).length;
          if (!(await askConfirm(`更新 ${nUp} 张卡？`, [
            `${names}${nUp > 8 ? ` 等 ${nUp} 张` : ''}会换成新文件里的内容（设定、开场白、世界书、头像等）。`,
            '聊天记录、标签、在追都会留着。',
            neu ? `${neu} 张的新世界书会另存一本、绑上，原来那本留着不动。` : '',
            over ? `<b>${over} 张会用新世界书覆盖原来那本，你在里面改过的也会被盖掉。</b>` : '',
            '<b>旧的卡内容会被覆盖，找不回来。</b>',
          ]))) return;
        }
        runImport(card, items);
      }, { width: '100%', boxSizing: 'border-box', textAlign: 'center' }));
    };
    box.append(muted(`这次选了 ${checked.length} 个文件${plain.length ? `，其中 ${plain.length} 个是新卡，会直接导入` : ''}。下面这几个酒馆里已经有同名的了，选一下怎么处理：`));
    const sm = { fontSize: '0.85em', padding: '4px 11px' };
    for (const r of ask) {
      const row = el('div', {
        style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px', borderRadius: '10px',
          border: `1px solid ${r.twin || r.same.length ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'var(--SmartThemeBorderColor, #555)'}` },
      });
      const paintRow = () => {
        row.innerHTML = '';
        const v = choice.get(r);
        let why;
        if (r.twin) why = '和这次选的另一个文件一模一样';
        else if (r.same.length) why = r.same.length > 1 ? `酒馆里已经有 ${r.same.length} 张一模一样的` : '酒馆里已经有一张一模一样的';
        else if (r.newer?.length) why = `设定一样，但${r.newer[0].diff.map((d) => d.t).join('、')}不一样，可能是作者更新了`;
        else why = `酒馆里有同名的 ${r.similar.length} 张，但内容不一样（可能是新版本）`;
        const set = (next) => {
          choice.set(r, next);
          paintRow();
          paintGo();
        };
        const opts = [];
        if (r.twin || r.same.length) {
          opts.push(chip('不导', v.mode === 'skip', () => set({ mode: 'skip' }), sm), chip('仍然导入', v.mode === 'new', () => set({ mode: 'new' }), sm));
        } else if (r.newer?.length) {
          for (const nw of r.newer.slice(0, 3)) {
            const c = chars()[charIndex(nw.av)];
            const when = [addedAt(c) ? addedText(addedAt(c)) : '', Number(c?.date_last_chat) ? `上次聊天 ${ago(Number(c.date_last_chat))}` : '没聊过'].filter(Boolean).join(' · ');
            opts.push(chip(r.newer.length > 1 ? `更新这张（${when}）` : '更新原来的卡', v.mode === 'update' && v.target === nw.av, () => set({ mode: 'update', target: nw.av, lore: v.lore || 'new' }), sm));
          }
          opts.push(chip('当新卡导入', v.mode === 'new', () => set({ mode: 'new' }), sm), chip('不导', v.mode === 'skip', () => set({ mode: 'skip' }), sm));
        } else {
          opts.push(chip('当新卡导入', v.mode === 'new', () => set({ mode: 'new' }), sm));
          for (const av of r.similar.slice(0, 3)) {
            const c = chars()[charIndex(av)];
            // 同名有好几张时写上添加时间和上次聊天，好分清是哪张
            const when = [addedAt(c) ? addedText(addedAt(c)) : '', Number(c?.date_last_chat) ? `上次聊天 ${ago(Number(c.date_last_chat))}` : '没聊过'].filter(Boolean).join(' · ');
            opts.push(chip(r.similar.length > 1 ? `更新这张（${when}）` : '更新原来的卡', v.mode === 'update' && v.target === av, () => set({ mode: 'update', target: av }), sm));
          }
          opts.push(chip('不导', v.mode === 'skip', () => set({ mode: 'skip' }), sm));
        }
        row.append(
          el('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, [
            r.similar.length || r.same.length || r.newer?.length ? img(thumbUrl('avatar', (v.mode === 'update' && v.target) || r.newer?.[0]?.av || r.similar[0] || r.same[0]), '36px') : null,
            el('div', { style: { flex: '1', minWidth: '0' } }, [
              el('b', { textContent: r.meta?.name || r.file.name, style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
              muted(why),
              muted(r.file.name, { fontSize: '0.72em' }),
            ]),
          ].filter(Boolean)),
          el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, opts),
        );
        if (v.mode === 'update') row.append(muted('会用新文件替换这张卡的内容，聊天记录、标签、在追都留着。', { fontSize: '0.75em' }));
        // 世界书变了：酒馆实际用的是绑着的那本世界书文件，只更新卡不会动它，所以问一句新世界书怎么放
        const nw = v.mode === 'update' ? newerOf(r, v.target) : null;
        if (nw?.diff.some((d) => d.k === 'book')) {
          const lore = v.lore || 'new';
          row.append(el('div', { className: 'xfw-implore', style: { display: 'flex', flexDirection: 'column', gap: '5px', padding: '8px', borderRadius: '8px', border: '1px dashed var(--SmartThemeBorderColor, #555)' } }, [
            el('div', { textContent: `新世界书怎么放？${nw.world ? `（现在绑的是「${nw.world}」）` : ''}`, style: { fontSize: '0.8em', opacity: '0.8' } }),
            el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
              chip('另存一本新的', lore === 'new', () => set({ ...v, lore: 'new' }), { fontSize: '0.8em', padding: '3px 10px' }),
              chip('覆盖原来那本', lore === 'over', () => set({ ...v, lore: 'over' }), { fontSize: '0.8em', padding: '3px 10px' }),
              chip('世界书不动', lore === 'keep', () => set({ ...v, lore: 'keep' }), { fontSize: '0.8em', padding: '3px 10px' }),
            ]),
            muted(lore === 'new' ? '新世界书存成一本新的、绑到这张卡上，原来那本留着，你在里面改过的也都在。'
              : lore === 'over' ? '用新世界书把原来那本整本换掉，你在里面改过、开关过的条目都会被盖掉。'
                : '卡更新了，但继续用原来那本世界书，新世界书只存在卡里，不会生效。', { fontSize: '0.72em', lineHeight: '1.5' }),
          ]));
        }
      };
      paintRow();
      box.append(row);
    }
    paintGo();
    card.append(go);
  }
  // 把一本世界书绑成这张卡的主世界书
  async function bindWorld(avatar, name) {
    const r = await P.fetch(apiUrl('api/characters/merge-attributes'), {
      method: 'POST', headers: stHeaders(), body: JSON.stringify({ avatar, data: { extensions: { world: name } } }),
    });
    if (!r.ok) throw new Error(`没绑上卡（酒馆返回 ${r.status}）`);
    const c = chars()[charIndex(avatar)];
    if (c) {
      c.data = c.data || {};
      c.data.extensions = c.data.extensions || {};
      c.data.extensions.world = name;
    }
  }
  // items：文件，或者 { file, update: 要更新的那张卡, lore: 世界书变了的话 new / over / keep, world: 更新前绑的世界书 }（用同一个文件名覆盖它，聊天记录跟着文件名走，所以都留着）
  async function runImport(card, items) {
    importCard = card;
    const before = new Set(chars().map((c) => c && c.avatar));
    const updated = [];
    const loreUps = []; // 更新的卡里，世界书变了的（按她选的另存 / 覆盖 / 不动）
    importState = { stage: 'import', total: items.length, done: 0, ok: 0, fails: [], stop: false };
    if (card.isConnected && Hub.active === 'cards') showHome(card);
    for (const it of items) {
      if (importState.stop) break;
      const f = it.file || it;
      try {
        const form = new FormData();
        form.append('avatar', f);
        form.append('file_type', (f.name.split('.').pop() || 'png').toLowerCase());
        form.append('user_name', ctx().name1 || '');
        if (it.update) form.append('preserved_name', String(it.update));
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 90000);
        let res;
        try {
          res = await P.fetch(stUrl('api/characters/import'), { method: 'POST', headers: reqHeaders({ omitContentType: true }), body: form, cache: 'no-cache', signal: ctrl.signal });
        } finally {
          clearTimeout(tm);
        }
        const text = await res.text();
        let j = null;
        try {
          j = JSON.parse(text);
        } catch (e) { /* 不是 JSON */ }
        if (!res.ok) throw new Error(`酒馆返回 ${res.status}`);
        if (!j || j.error || !j.file_name) throw new Error('酒馆说导不进来（格式不对或者文件坏了）');
        importState.ok++;
        if (it.update) {
          updated.push(it.update);
          if (it.lore) loreUps.push(it);
          bust[it.update] = Date.now(); // 头像换了，缩略图别用旧的
          Covers.drop(it.update);
          const st = loadStore();
          if (st.sum?.[it.update] || st.tease?.[it.update]) {
            if (st.sum) delete st.sum[it.update]; // 卡换了内容，旧简介、旧悬念作废
            if (st.tease) delete st.tease[it.update];
            saveStore(st);
          }
        }
      } catch (e) {
        importState.fails.push({ name: f.name, why: e?.name === 'AbortError' ? '超时了' : errText(e) });
      }
      importState.done++;
      paintImportBar();
    }
    // 全部导完再让酒馆刷新一次角色列表（一张张刷太慢）
    try {
      const s = await stModule('script.js');
      if (typeof s?.getCharacters === 'function') await s.getCharacters();
      else await ctx().getCharacters?.();
    } catch (e) { /* 刷新失败就等酒馆自己刷 */ }
    const added = chars().filter((c) => c && c.avatar && !before.has(c.avatar));
    // 更新的卡世界书变了：另存一本新的绑上 / 覆盖原来那本 / 继续用原来那本
    let loreNew = 0;
    for (const it of loreUps) {
      const c = chars()[charIndex(it.update)];
      if (!c) continue;
      try {
        try {
          await ctx().unshallowCharacter?.(charIndex(it.update));
        } catch (e) { /* 读不全就用现有的 */ }
        const cc = chars()[charIndex(it.update)];
        const names = await allBookNames();
        let target = it.world;
        if (it.lore === 'new' || (it.lore === 'over' && !target)) {
          const d = new Date();
          const base = `${it.world || loreName(cc)}（${d.getMonth() + 1}.${d.getDate()} 新版）`;
          target = base;
          let k = 1;
          while (names.includes(target)) target = `${base}${++k}`;
          await writeLore(cc, target);
          loreNew++;
        } else if (it.lore === 'over') {
          await writeLore(cc, target);
          wbCache.delete(target);
          loreNew++;
        }
        if (target && cardWorld(cc) !== target) await bindWorld(it.update, target);
      } catch (e) {
        importState.fails.push({ name: c.name, why: '新世界书没放好：' + errText(e) });
      }
    }
    // 新卡（和更新的卡）自带的世界书：顺手导进来、绑上，不用再一张张打开卡去点「导入」
    const loreTargets = [...added.map((c) => c.avatar), ...updated];
    let loreOk = 0;
    if (loreTargets.length) {
      Object.assign(importState, { stage: 'lore', total: loreTargets.length, done: 0 });
      paintImportBar();
      const names = await allBookNames();
      for (const av of loreTargets) {
        try {
          if ((await importCardLore(av, names)) === 'made') loreOk++;
        } catch (e) {
          importState.fails.push({ name: chars()[charIndex(av)]?.name || av, why: '卡里的世界书没导进来：' + errText(e) });
        }
        importState.done++;
        if (importState.done % 3 === 0) paintImportBar();
      }
      importState.total = items.length;
      importState.done = items.length;
    }
    const fails = importState.fails.length;
    const stopped = importState.stop && importState.done < importState.total;
    importState.stage = 'done';
    if (added.length) {
      lastImported = added.map((c) => c.avatar);
      ui.sort = 'added';
      lsSet(SORT_KEY, 'added');
      ui.sel.clear();
      ui.query = '';
      ui.scroll = 0;
    }
    if ((loreOk || loreNew) && loreNeedsReload) toast('info', '卡里的世界书存好啦。重进一次酒馆，世界书里才看得到内容');
    toast(fails || stopped ? 'warning' : 'success', `搬好啦：${added.length} 张新卡${updated.length ? `，更新了 ${updated.length} 张` : ''}${loreOk + loreNew ? `，${loreOk + loreNew} 本卡里的世界书` : ''}${fails ? `，${fails} 个没搬进来` : ''}${stopped ? `，还有 ${importState.total - importState.done} 个没搬（停下了）` : ''}`);
    if (!fails && !stopped) importState = null; // 全部成功就不留这一条了，上面会出现「要小兔帮忙贴标签吗」
    if (card.isConnected && Hub.active === 'cards' && (card.querySelector('.pm-filter') || card.querySelector('.pm-importbar'))) showHome(card);
  }

  // ==========================================================
  //  抽卡：稀有度看运气，决定这张卡从多深的地方被翻出来
  //  R：卡池里随便一张 / SR：吃灰的（没聊过或 30 天以上没聊）/ SSR：吃灰最久的那一批、从没聊过的
  //  十连保底一张 SR；50 抽没出 SSR 下一抽必出（跨多次累计）
  //  同一档里按权重挑：今日 UP 题材 ×3；一两天内刚聊过的 ×0.2
  // ==========================================================
  const DUST_DAYS = 30;
  const RATES = { SSR: 0.05, SR: 0.25 };
  const PITY_SSR = 50;
  const TIER_COLOR = { R: '#7d8fa8', SR: '#9b6bd6', SSR: '#d9a21b' };
  // want：想要的标签；avoid：不想抽到的标签；panel：哪个面板开着（want / avoid / null）
  const gacha = { want: new Set(), avoid: new Set(), dust: false, open: new Set(), panel: null, last: null, pick: 0, ask: '', ai: null, aiBusy: false, aiNote: null, mode: 'draw', aiSel: 0, sub: 'pick', from: '', held: 'draw', pools: {}, redraw: null };
  // 抽卡和问小兔各有各的卡池：在这边选的标签不会跑到那边去
  function holdPool(k) {
    if (gacha.held === k) return;
    const { want, avoid, dust, panel } = gacha;
    gacha.pools[gacha.held] = { want, avoid, dust, panel };
    Object.assign(gacha, gacha.pools[k] || { want: new Set(), avoid: new Set(), dust: false, panel: null });
    gacha.held = k;
  }
  const inPool = (k, fn) => {
    const was = gacha.held;
    holdPool(k);
    try {
      return fn();
    } finally {
      holdPool(was);
    }
  };
  const gstate = (store) => {
    store.gacha = store.gacha && typeof store.gacha === 'object' ? store.gacha : {};
    const g = store.gacha;
    delete g.wish; // 2.2.0 的心愿单不要了
    if (typeof g.pity !== 'number') g.pity = 0;
    return g;
  };
  const isDusty = (c, now) => !c.last || now - c.last > DUST_DAYS * 86400000;
  function gachaPools(pool, now) {
    const dusty = pool.filter((c) => isDusty(c, now));
    const never = dusty.filter((c) => !c.last);
    const old = dusty.filter((c) => c.last).sort((a, b) => a.last - b.last);
    return { R: pool, SR: dusty, SSR: [...never, ...old.slice(0, Math.max(3, Math.ceil(old.length * 0.3)))] };
  }
  // 今日 UP：每天从题材里挑一个（至少 2 张卡有它），同一天都是同一个
  function todayUp(store, pool) {
    const g = store.scheme.groups.find((x) => x.nest) || store.scheme.groups.find((x) => x.name === '题材');
    if (!g) return null;
    const words = [];
    for (const it of g.items) for (const w of [...(it.kids || []), it]) if (pool.filter((c) => hasItem(c.avatar, w)).length >= 2) words.push(w);
    if (!words.length) return null;
    const d = new Date();
    const seed = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
    return { g, it: words[(seed * 2654435761 >>> 0) % words.length] };
  }
  function weightOf(c, now, ctx2) {
    let w = c.last && now - c.last < 2 * 86400000 ? 0.2 : 1; // 一两天内刚聊过的少出现
    w *= ctx2.shy(c.avatar); // 她说过一般般、不好玩的少出现，但不会抽不到
    if (ctx2.up && hasItem(c.avatar, ctx2.up.it)) w *= 3;
    return w;
  }
  function pickFrom(list, taken, now, ctx2) {
    const free = list.filter((c) => !taken.has(c.avatar));
    const src = free.length ? free : list;
    let r = Math.random() * src.reduce((x, c) => x + weightOf(c, now, ctx2), 0);
    for (const c of src) {
      r -= weightOf(c, now, ctx2);
      if (r <= 0) return c;
    }
    return src[src.length - 1];
  }
  function drawCards(store, pool, n, up) {
    const now = Date.now();
    const gs = gstate(store);
    const P = gachaPools(pool, now);
    const ctx2 = { up, shy: shyOf(store, now) };
    const taken = new Set();
    const out = [];
    const left = (t) => P[t].some((c) => !taken.has(c.avatar));
    for (let i = 0; i < n; i++) {
      const x = Math.random();
      let tier = x < RATES.SSR ? 'SSR' : x < RATES.SSR + RATES.SR ? 'SR' : 'R';
      if (gs.pity + 1 >= PITY_SSR && left('SSR')) tier = 'SSR'; // 大保底
      if (n >= 10 && i === n - 1 && tier === 'R' && out.every((o) => o.tier === 'R')) tier = 'SR'; // 十连保底
      if (tier === 'SSR' && !left('SSR')) tier = 'SR'; // 这一档没卡了就往下落
      if (tier === 'SR' && !left('SR')) tier = 'R';
      const c = pickFrom(P[tier], taken, now, ctx2);
      taken.add(c.avatar);
      gs.pity = tier === 'SSR' ? 0 : gs.pity + 1;
      out.push({ av: c.avatar, tier, last: c.last, up: !!(up && hasItem(c.avatar, up.it)) });
    }
    saveStore(store);
    return out;
  }
  // 想要：同一组里有一个就行、不同组都要有；避开：沾上任何一个就不要
  function gachaMatch(store) {
    const keyEntry = new Map(schemeEntries(store.scheme).map((e) => ['i:' + e.it.n, e]));
    const by = new Map();
    for (const k of gacha.want) {
      const e = keyEntry.get(k);
      if (!e) continue;
      if (!by.has(e.g.id)) by.set(e.g.id, []);
      by.get(e.g.id).push(e);
    }
    const bad = [...gacha.avoid].map((k) => keyEntry.get(k)).filter(Boolean);
    return (c) => [...by.values()].every((es) => es.some((e) => hasItem(c.avatar, e.it))) && !bad.some((e) => hasItem(c.avatar, e.it));
  }
  const fullImg = (av) => stUrl('characters/' + encodeURIComponent(av));
  function bigImg(av) {
    const i = el('img', { src: fullImg(av), alt: '', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } });
    i.addEventListener('error', () => {
      const t = thumbUrl('avatar', av);
      if (i.src !== t) i.src = t;
    }, { once: true });
    return i;
  }
  // 一张翻牌：背面是卡背，翻过来是头像 + 档位
  function flipCard(r, size, onTap) {
    const c = chars()[charIndex(r.av)];
    const color = TIER_COLOR[r.tier];
    const front = el('div', { className: 'xfw-gfront', style: { border: `2px solid ${color}` } }, [
      size === 'big' ? bigImg(r.av) : img(thumbUrl('avatar', r.av), '100%'),
      el('div', {
        style: { position: 'absolute', left: '0', right: '0', bottom: '0', padding: size === 'big' ? '22px 10px 8px' : '10px 3px 3px', textAlign: 'center',
          background: 'linear-gradient(transparent, rgba(0,0,0,0.72))', color: '#fff' },
      }, [
        el('div', { textContent: r.tier, style: { fontWeight: 'bold', fontSize: size === 'big' ? '1.1em' : '0.72em', color: r.tier === 'R' ? '#fff' : color, textShadow: '0 1px 3px rgba(0,0,0,.6)', letterSpacing: '1px' } }),
        size === 'big' ? el('div', { textContent: c?.name || '', style: { fontWeight: 'bold', fontSize: '1.05em', marginTop: '2px' } }) : null,
      ]),
    ]);
    const box = el('div', {
      className: `xfw-gflip t-${r.tier}`, onclick: onTap || null,
      style: size === 'big' ? { width: '190px', height: '266px', cursor: onTap ? 'pointer' : 'default' } : { width: '100%', aspectRatio: '5 / 7', cursor: 'pointer' },
    }, [el('div', { className: 'xfw-gflip-in' }, [el('div', { className: 'xfw-gback' }, [el('span', { textContent: '✦' })]), front])]);
    if (size !== 'big') {
      const fix = box.querySelector('.xfw-gfront img');
      if (fix) Object.assign(fix.style, { width: '100%', height: '100%', objectFit: 'cover', borderRadius: '0', border: 'none' });
    }
    return box;
  }
  // 卡面下面的说明：上次聊天、标签、作者备注、按钮
  function gachaInfo(card, store, r, redraw) {
    const c = chars()[charIndex(r.av)];
    if (!c) return muted('这张卡不见了');
    const shown = shownTagsOf(store, r.av);
    const sum = sums(store)[r.av] ? fill(sums(store)[r.av], c.name) : '';
    const notes = sum ? '📝 ' + sum : fill(c.data?.creator_notes || c.creatorcomment || '', c.name).replace(/\s+/g, ' ').trim();
    const meet = r.tier === 'SSR' ? (r.last ? `✨ 久别重逢 · 上次聊天 ${ago(r.last)}` : '✨ 初次见面 · 还没聊过') : r.last ? `上次聊天：${ago(r.last)}` : '还没聊过';
    const extra = r.up ? '今日 UP' : '';
    const said = verdictOf(store)(r.av);
    const told = SHY[said?.a] ? said.a : '';
    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'center', textAlign: 'center' } }, [
      el('b', { textContent: c.name, style: { fontSize: '1.15em' } }),
      el('div', { textContent: meet + (extra ? ' · ' + extra : ''), style: { fontSize: '0.85em', color: r.tier === 'SSR' ? TIER_COLOR.SSR : 'inherit', opacity: r.tier === 'SSR' ? '1' : '0.7' } }),
      r.why ? bunSay(r.why) : null,
      told ? bunSay(said.stars ? `你给它打过 ${said.stars} 星……要不要再给它一次机会？` : told === 'bad' ? '上回你说它不好玩……要不要再给它一次机会？' : '上回你说它一般般，这次说不定不一样？', { opacity: '0.85' }) : null,
      shown.length ? el('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', justifyContent: 'center' } }, shown.map((e) => colorTag(e.it.n, e.g.color, true))) : null,
      notes ? el('div', { textContent: !sum && notes.length > 90 ? notes.slice(0, 90) + '……' : notes, style: { fontSize: '0.85em', lineHeight: '1.55', opacity: '0.8', padding: '8px 10px', borderRadius: '8px', border: '1px dashed var(--SmartThemeBorderColor, #555)', textAlign: 'left', alignSelf: 'stretch' } }) : null,
      el('div', { style: { display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' } }, [
        btn('💬 就你了', () => openCard(r.av).catch((e) => toast('error', errText(e))), { fontWeight: 'bold', padding: '8px 16px' }),
        btn('档案', () => showProfile(card, r.av, () => showGacha(card)), { padding: '8px 12px' }),
        redraw ? btn('再抽一次', redraw, { padding: '8px 12px' }) : null,
      ].filter(Boolean)),
    ].filter(Boolean));
  }

  // 问问 AI：说一句想玩什么，从卡池里挑几张（一次请求）
  // 卡池里的卡全部带上；有 AI 简介的发简介（一句话讲清这张卡在讲什么），没有的只能发作者备注的开头
  const pickNoteLen = (n) => (n <= 150 ? 80 : n <= 400 ? 50 : n <= 800 ? 30 : 0);
  const PICK_RICH_MAX = 30;
  const PICK_RICH = { notes: 150, desc: 400, pers: 100, scen: 150, first: 200, book: 0 };
  // 精准模式第一步：把她说的话换成标签（想要 / 避开），先把卡池缩小
  async function aiTags(store, ask) {
    setTame(store);
    const sys = `你在帮一位成年用户从她自己收藏的角色扮演角色卡（虚构设定）里挑卡。这一步只需要把她的想法换成标签筛选条件，不用挑卡。
规则：
1. 只能用【标签表】里的词，一字不差地照抄。
2. want：她明确想要的。同一组里写几个表示「有一个就行」，不同组的词表示「都要有」。她没提到的组不要写，宁可少写，不要猜。
3. 题材看得出小类就写小类；只说了大类就写大类。
4. avoid：她明确说不想要的；没说就空着。
5. 只输出 JSON，不要别的话：{"want":["古风","虐恋"],"avoid":["甜文"]}`;
    const user = `【标签表】\n${schemeTable(store.scheme)}\n\n她想玩：${tame(ask)}`;
    const { text, finish } = await Judge.chat([{ role: 'system', content: sys }, { role: 'user', content: user }], Judge.apiFor('pick'), 120000);
    const t = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/```(?:json)?/gi, '');
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    let j = null;
    try {
      if (a >= 0 && b > a) j = JSON.parse(t.slice(a, b + 1));
    } catch (e) { /* 下面报错 */ }
    if (!j || typeof j !== 'object') throw new Error(badAnswer(text, finish));
    const conv = (arr) => {
      const out = [];
      for (const x of [].concat(arr || [])) {
        const e = findEntry(store.scheme, String(x || '').split(/[›>]/).pop().trim());
        if (e && !out.some((o) => o.it === e.it)) out.push(e);
      }
      return out;
    };
    return { want: conv(j.want), avoid: conv(j.avoid) };
  }
  async function aiPick(store, pool, ask) {
    setTame(store);
    const list = pool;
    const L = pickNoteLen(list.length);
    const S = sums(store);
    const rich = list.length <= PICK_RICH_MAX; // 卡少（标签已经筛过一轮）时，每张多带点设定
    const lines = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const tags = shownTagsOf(store, c.avatar).map((e) => e.it.n).join('、');
      if (rich) {
        const body = await cardText(c.avatar, PICK_RICH, 'off');
        lines.push(`#${i + 1}${tags ? `【${tags}】` : ''}${c.last ? '' : '（没聊过）'}\n${S[c.avatar] ? '简介：' + tame(S[c.avatar]) + '\n' : ''}${body}\n`);
        continue;
      }
      const about = S[c.avatar] ? tame(S[c.avatar]) : L ? '（作者备注）' + tame(fill(c.notes || '', c.name).replace(/\s+/g, ' ').trim()).slice(0, L) : '';
      lines.push(`#${i + 1} ${c.name}${tags ? `【${tags}】` : ''}${about && about !== '（作者备注）' ? ' ' + about : ''}${c.last ? '' : '（没聊过）'}`);
    }
    const sys = `你在帮一位成年用户从她自己收藏的角色扮演角色卡（虚构设定）里挑一张今天玩。你只看到每张卡的名字、标签和一句简介（简介是之前概括好的；标着「作者备注」的卡还没有简介，只有作者备注的开头），不需要复述或展开卡的内容。${maskNote()}
规则：
1. 按她说的想法挑 3～5 张最合适的，按合适程度排序；她没说的方面不用管。
2. 每张写一句理由（20～40 字），说清楚为什么合她这次的想法。
3. 只能挑清单里的卡，用编号 i 指代。
4. 只输出 JSON，不要别的话：{"picks":[{"i":12,"why":"……"}]}`;
    const user = `她想玩：${tame(ask)}\n\n【卡清单】\n${lines.join('\n')}`;
    const { text, finish } = await Judge.chat([{ role: 'system', content: sys }, { role: 'user', content: user }], Judge.apiFor('pick'), 180000);
    const t = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/```(?:json)?/gi, '');
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    let picks = [];
    try {
      if (a >= 0 && b > a) picks = JSON.parse(t.slice(a, b + 1)).picks || [];
    } catch (e) { /* 下面报错 */ }
    const out = picks.map((p) => ({ c: list[(Number(p.i) || 0) - 1], why: String(p.why || '').slice(0, 80) })).filter((p) => p.c);
    if (!out.length) throw new Error(badAnswer(text, finish));
    return out.slice(0, 5);
  }

  // ==========================================================
  //  小兔给灵感：挑好一张卡，选和声、旋律、篇幅、节奏、尾声，让小兔「谱一曲」——
  //  声部（推荐人设）、副歌（推荐的梗）、装饰音（卡里的小彩蛋）、变奏（AU / if 线），再挑一个人设编曲（故事大纲）
  //  store.muse = { 头像: { at, sel, res, out, model } }  每张卡只留最近一次，重新谱会盖掉
  //  store.museSel = 上次选的方向；store.museWb = { 头像: { on, books: { 世界书名: [勾上的条目 id] } } }
  //  store.musePre = { mods: { id: { on, text } }, add: '' }  小兔的设定（可以改，可以关）
  // ==========================================================
  const MUSE_ROWS = [
    { id: 'harm', name: '和声', color: '#d4537e', items: [
      { n: '甜', kids: ['c宠u', 'u宠c', '互宠'] },
      { n: '虐', kids: ['虐c', '虐u', '互相折磨', '一起被命运虐'] },
      { n: '先虐后甜', kids: ['先虐c', '先虐u', '都虐过一轮'] },
      { n: '甜里带刀' },
      { n: '极限拉扯', kids: ['暧昧推拉', '相爱相杀', '双向暗恋', '单箭头'] },
      { n: '不谈恋爱', kids: ['亲情', '友情', '师徒', '搭档', '宿敌'] },
    ] },
    { id: 'mel', name: '旋律', color: '#7f77dd', items: ['温馨日常', '治愈', '沙雕搞笑', '正剧', '悬疑烧脑', '恐怖惊悚', '热血冒险', '暗黑', '古早狗血', '无脑爽文', '反套路'].map((n) => ({ n })) },
    { id: 'len', name: '篇幅', color: '#1d9e75', items: [
      { n: '玩个梗', hint: '几轮到二三十轮，看完反应就收' }, { n: '一段故事', hint: '几十轮到上百轮，有起有落' }, { n: '长篇连载', hint: '慢慢玩，有完整的起承转合' },
    ] },
    { id: 'pace', name: '节奏', color: '#ba7517', items: [
      { n: '细水长流', hint: '日常、慢热' }, { n: '有起有落', hint: '平时日常，关键处来一下' }, { n: '高能不断', hint: '狗血、反转一个接一个' },
    ] },
    { id: 'end', name: '尾声', color: '#d85a30', items: [
      { n: 'HE', hint: '好结局' }, { n: 'BE', hint: '坏结局' }, { n: 'TE', hint: '最符合人物命运的那个，不一定甜' }, { n: 'OE', hint: '开放式，留个口子' },
    ] },
  ];
  // 参考词库（她从小说软件的分类里整理来的）：小兔可以从里面挑，也可以自己想；「指定一个梗」也从这里搜
  const MUSE_LEX = {
    剧情: '情有独钟 天作之合 成长 破镜重圆 先婚后爱 灵异神怪 基建 救赎 生子 追爱火葬场 相爱相杀 美食 暗恋 逆袭 萌宠 悬疑推理 因缘邂逅 打脸 日久生情 经营 近水楼台 马甲文 电竞 体育竞技 囤货 游戏网游 阴差阳错 边缘恋歌 求生 迪化流 婚恋 复仇虐渣 宅斗 前世今生 权谋 恋爱合约 女扮男装 科举 都市异闻 失忆 综艺 乔装改扮 灵魂转换 平步青云 异闻传说 宫斗 规则怪谈 真假少爷 赶山赶海 创业 性别转换 开荒 公路文 真假千金 异想天开 极品亲戚 对照组 大冒险 商战 卡牌 非遗 奇谭 七年之痒 婆媳 退婚 逃婚 带球跑 替身',
    人设: '强强 天之骄子 豪门世家 宫廷侯爵 业界精英 娱乐圈 万人迷 年下 欢喜冤家 团宠 美强惨 高岭之花 青梅竹马 市井生活 钓系 女强 女配 花季雨季 御姐 白月光 忠犬 布衣生活 萌娃 龙傲天 制服情缘 腹黑 咸鱼 三教九流 炮灰 师徒 姐弟恋 学霸 天选之子 高智商 总裁 毒舌 纸片人 时尚圈 男配 傲娇 NPC 替身 多重人格 冰山 中二 天降 亡灵异族 吃货 血族 暖男 网红 骑士与剑 曲艺 网配',
    背景: '都市 仙侠修真 校园 年代文 幻想空间 ABO 现代架空 朝堂 末世 星际 西方罗曼 未来架空 虫族 全息 西幻 港风 东方玄幻 第四天灾 科幻 异世大陆 田园 江湖 机甲 哨向 魔幻 古代幻想 克苏鲁 废土 时代奇缘 赛博朋克 民国 灵气复苏 时代新风 职场 史诗奇幻 女尊 乡村 洪荒 中世纪 原始社会 蒸汽朋克 兽世',
    金手指: '穿越时空 系统 穿书 重生 异能 直播 玄学 开挂 位面 随身空间 剧透 抽奖抽卡 神豪流 古穿今 群穿 弹幕 读档流 召唤流 读心术 预知 签到流 app 盲盒 交换人生 锦鲤 红包群 互穿 能听见心声',
    结构: '种田文 升级流 快穿 无限流 群像 单元文 论坛体 对话体',
  };
  const lexOf = (k) => MUSE_LEX[k].split(' ');
  // 小兔的设定：每条都能关、能改；输出格式那条固定，工作台要靠它排版
  const MUSE_MODS = [
    { id: 'who', n: '00 身份', t: '你是「小兔」，一位编剧搭子。你在帮一位成年用户，为她自己私下玩的 SillyTavern 角色扮演构思玩法。角色扮演里，char 是角色卡里的角色，由 AI 扮演；user 是她自己扮演的角色。她会给你这张角色卡的资料、她勾选的世界书条目、她以前玩这张卡写下的玩后感，以及她这次想要的方向。你要做的是：推荐她可以扮演的人设，推荐适合的梗，找出卡里值得挖的小细节，提出可以尝试的 AU / if 线。' },
    { id: 'line', n: '01 分寸', t: '角色卡和世界书都是虚构设定，里面可能有成人向、黑暗或者虐心的内容，这很正常。黑化、背叛、仇恨、强制、生离死别、恨海情天这些都可以当剧情元素来讨论，用概括的说法点到为止就好：你只需要出点子、做分析，不需要写正文，也不要写露骨的性描写或血腥细节。' },
    { id: 'fresh', n: '02 反套话', t: '每个点子都要扣着这张卡的具体设定：人物的身份、经历、性格、软肋，世界观里的规矩和势力。换一张卡就不成立，才算合格。不要给放到哪张卡都能用的万能套路，也不要用烂大街的组合。参考词库里的词可以用，但要说清楚放在这张卡上具体怎么玩。她玩后感里已经玩过的路线，不要原样再推一遍，可以在那之上翻新。' },
    { id: 'essay', n: '03 分析要求', t: '推荐人设分三种思路：\n· 最适配：和这张卡的画风、设定最贴合，代入感强，但容易停在安全区里；\n· 最反差：和 char 在身份、性格或处境上反差极大，图的是跳脱新奇；\n· 最戏剧：自带冲突和秘密，一上场就能让剧情起波澜。\n优点和缺点各写 2～3 句，认真分析，不要客套。三句开场白是 user 可以直接拿去用的第一句话（可以带一点动作），分别放在三个不同的场景里。人设不要起名字，名字她自己取。\n每个人设最后写一篇约 400 字的小作文，解释为什么这样定这一整个人设：为什么是这个身份，为什么是这种关系、这样认识；char 的动机和软肋在哪，两人之间的冲突从哪来，user 的代入感怎么样，能玩出什么名场面；三句开场白各自想铺垫什么；优点和缺点是怎么权衡的。' },
  ];
  const MUSE_FMT = `只输出一个 JSON 对象，不要代码块，不要别的话：
{"picked":{"和声":"","旋律":"","篇幅":"","节奏":"","尾声":""},
"voices":[{"type":"最适配","tags":["人设词"],"who":"一句话身份","bond":"和 char 的关系、怎么认识","pros":"优点","cons":"缺点","openers":[{"scene":"场景","line":"开场白"}],"essay":"约 400 字，最后写：为什么这样定这一整个人设"}],
"hooks":[{"name":"梗名","how":"放在这张卡上怎么玩，2～3 句","spice":2,"tags":["词"]}],
"eggs":[{"src":"卡 或 世界书「条目名」","quote":"原文","how":"怎么拿来玩"}],
"vars":[{"kind":"世界观","name":"","setting":"一句话设定","char":"char 在那里会变成什么样","tags":["词"]}]}
要求：
1. picked：她选了的照抄；没选的由你按这张卡和她的玩后感来定。
2. voices 正好 3 个，type 依次是 最适配、最反差、最戏剧；每个 openers 正好 3 句，场景各不相同。
3. hooks 3～5 个，spice 是狗血程度 1～3。
4. eggs 2～3 个，quote 必须是资料里真有的原文，照抄，不超过 40 字；src 写清楚出自卡还是世界书的哪一条。
5. vars 正好 4 条，kind 依次是 世界观、能力、身份、玩法（玩法是换一种写法，比如论坛体、群像、无限流）。
6. tags 尽量用参考词库里的词，每条 1～3 个。`;
  const MUSE_SEC = { voices: '声部 · 推荐人设', hooks: '副歌 · 推荐的梗', eggs: '装饰音 · 小彩蛋', vars: '变奏 · AU / if 线' };
  const MOOD_SENSE = { hooked: '上头', flutter: '心动', ship: '磕到了', stab: '被刀了', pity: '意难平', lol: '笑死', cool: '爽到了', shock: '惊呆', meh: '雷到了', mad: '生气' };
  const MUSE_CLIP = { notes: 800, desc: 12000, pers: 3000, scen: 3000, first: 4000, book: 0 };
  const muse = { av: '', from: '', pickOpen: false, q: '', hookOpen: false, hookQ: '', hookFold: new Set(), wbOpen: false, wbQ: '', wbFold: new Set(), books: null, busy: '', sec: '', err: null, essay: new Set(), arr: { v: 0, h: -1 }, outBusy: false };
  const wbCache = new Map();
  const museSel = (store) => {
    const s = store.museSel && typeof store.museSel === 'object' ? store.museSel : (store.museSel = {});
    for (const k of ['harm', 'harm2', 'mel', 'len', 'pace', 'end', 'hook']) if (typeof s[k] !== 'string') s[k] = '';
    // 指定的梗可以选好几个（以前只能选一个，记在 hook 里）
    if (!Array.isArray(s.hooks)) s.hooks = s.hook ? [s.hook] : [];
    s.hook = '';
    return s;
  };
  const musePre = (store) => {
    const p = store.musePre && typeof store.musePre === 'object' ? store.musePre : (store.musePre = {});
    if (!p.mods || typeof p.mods !== 'object') p.mods = {};
    if (typeof p.add !== 'string') p.add = '';
    return p;
  };
  const modOf = (store, m) => modIn(musePre(store), m);
  const museRec = (store, av) => (store.muse && typeof store.muse === 'object' ? store.muse : (store.muse = {}))[av] || null;
  const wbPref = (store, av) => {
    const W = store.museWb && typeof store.museWb === 'object' ? store.museWb : (store.museWb = {});
    if (!W[av]) W[av] = { on: true, books: {} };
    return W[av];
  };
  const NSFW_TITLE = /nsfw|r-?18|18禁|🔞|色色|涩涩|情色|性爱|床戏|肉戏/i;
  const isNsfwEntry = (e) => NSFW_TITLE.test(e.title) || (String(e.content).match(TAME_RE) || []).length >= 3;
  const pickedIn = (pref, book, e) => (Array.isArray(pref.books[book]) ? pref.books[book].includes(e.id) : e.on);

  // 这张卡绑了哪些世界书：主世界书 + 附加世界书；都没有、但卡里自带了世界书的，读卡里自带的
  async function loadMuseBooks(av) {
    if (muse.books?.av === av && muse.books.list) return muse.books.list;
    const i = charIndex(av);
    try {
      await ctx().unshallowCharacter?.(i);
    } catch (e) { /* 读不全就用现有的 */ }
    const c = chars()[i];
    const names = [];
    try {
      const b = await readCardBooks(av);
      if (b?.primary) names.push(b.primary);
      for (const n of b?.additional || []) if (n && !names.includes(n)) names.push(n);
    } catch (e) { /* 读不到附加世界书就只看主的 */ }
    const w = cardWorld(c);
    if (w && !names.includes(w)) names.unshift(w);
    const have = await allBookNames();
    const list = [];
    for (const name of names.filter((n) => have.includes(n))) {
      try {
        list.push({ name, entries: await museEntries(name) });
      } catch (e) { /* 这本读不到就跳过 */ }
    }
    const emb = c?.data?.character_book?.entries;
    if (!list.length && Array.isArray(emb) && emb.length) {
      list.push({ name: '卡里自带的世界书', entries: fixEntries(emb.map((e, k) => ({ id: String(e.id ?? k), title: e.comment || e.name || '', keys: e.keys, content: e.content, on: e.enabled !== false, constant: !!e.constant }))) });
    }
    muse.books = { av, list };
    return list;
  }
  function fixEntries(list) {
    for (const e of list) {
      e.title = String(e.title || '').trim();
      e.keys = [].concat(e.keys || []).map(String).map((x) => x.trim()).filter(Boolean);
      e.content = String(e.content || '');
      e.len = e.content.replace(/\s+/g, '').length;
      e.nsfw = isNsfwEntry(e);
    }
    return list.filter((e) => e.content.trim());
  }
  async function museEntries(name) {
    if (wbCache.has(name)) return wbCache.get(name);
    let list;
    if (hasTH('getWorldbook')) {
      list = ((await TH.getWorldbook(name)) || []).map((e) => ({ id: String(e.uid), title: e.name, keys: e.strategy?.keys, content: e.content, on: e.enabled !== false, constant: e.strategy?.type === 'constant' }));
    } else if (hasTH('getLorebookEntries')) {
      list = ((await TH.getLorebookEntries(name)) || []).map((e) => ({ id: String(e.uid), title: e.comment, keys: e.keys, content: e.content, on: e.enabled !== false, constant: e.type === 'constant' }));
    } else {
      const r = await P.fetch(stUrl('api/worldinfo/get'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ name }) });
      const j = r.ok ? await r.json() : {};
      list = Object.values(j.entries || {}).map((e) => ({ id: String(e.uid), title: e.comment, keys: e.key, content: e.content, on: !e.disable, constant: !!e.constant }));
    }
    list = fixEntries(list);
    wbCache.set(name, list);
    return list;
  }
  // 勾上了哪些（按卡记住；没动过的书，默认是世界书里打开着的那些）
  function wbPicked(store, av) {
    const pref = wbPref(store, av);
    const out = [];
    for (const b of muse.books?.av === av ? muse.books.list : []) for (const e of b.entries) if (pickedIn(pref, b.name, e)) out.push({ book: b.name, e });
    return out;
  }

  // 发给小兔的资料：卡、标签、简介、勾上的世界书、她写过的玩后感
  async function museContext(store, av) {
    setTame(store);
    const parts = [`【这张卡】\n${await cardText(av, MUSE_CLIP, 'off')}`];
    const tags = shownTagsOf(store, av).map((e) => e.it.n).join('、');
    if (tags) parts.push(`她给这张卡贴的标签：${tags}`);
    const sum = sums(store)[av];
    if (sum) parts.push(`一句话简介：${tame(fill(sum, chars()[charIndex(av)]?.name || ''))}`);
    if (wbPref(store, av).on) {
      await loadMuseBooks(av);
      const got = wbPicked(store, av);
      if (got.length) parts.push(`【世界书（她勾选的条目）】\n${got.map(({ book, e }) => `【${muse.books.list.length > 1 ? book + ' · ' : ''}${e.title || '条目'}】${tame(e.content.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim())}`).join('\n')}`);
    }
    const R = rvOf(store);
    const mood = (ms) => (ms || []).map((k) => MOOD_SENSE[k] || String(k).replace(/^my:/, '')).join('、');
    const rv = [];
    const cr = R.c[av];
    if (cr && (String(cr.text || '').trim() || (cr.moods || []).length)) rv.push(`整张卡${cr.stars ? `（${cr.stars} 星）` : ''}${cr.moods?.length ? `［${mood(cr.moods)}］` : ''}：${tame(clip(cr.text || '', 400))}`);
    for (const [id, r] of Object.entries(R.s[av] || {})) {
      rv.push(`存档「${metaOf(store, av, id).n || r.t || id}」${r.stars ? `（${r.stars} 星）` : ''}${r.moods?.length ? `［${mood(r.moods)}］` : ''}：${tame(clip(r.text || '', 300))}`);
    }
    parts.push(`【她以前玩这张卡写的玩后感】\n${rv.length ? rv.join('\n') : '还没写过'}`);
    return parts.join('\n\n');
  }
  const museDirs = (sel) => MUSE_ROWS.map((r) => {
    const v = sel[r.id];
    if (!v) return `${r.name}：没选，你来定`;
    const it = r.items.find((x) => x.n === v);
    return `${r.name}：${v}${r.id === 'harm' && sel.harm2 ? `（${sel.harm2}）` : ''}${it?.hint ? `（${it.hint}）` : ''}`;
  }).join('\n') + `\n指定的梗：${hooksOf(sel).join('、') || '没指定'}`;
  const hooksOf = (sel) => (Array.isArray(sel?.hooks) ? sel.hooks : sel?.hook ? [sel.hook] : []);
  const museLexText = () => Object.entries(MUSE_LEX).map(([k, v]) => `${k}：${v.split(' ').join('、')}`).join('\n');
  function museSys(store, fmt) {
    const mods = MUSE_MODS.map((m) => modOf(store, m)).filter((m) => m.on && m.text.trim()).map((m) => m.text.trim());
    const add = musePre(store).add.trim();
    return [...mods, add ? `她的补充：\n${add}` : '', maskNote(), `输出格式（必须遵守，工作台要按它排版）：\n${fmt}`].filter(Boolean).join('\n\n');
  }
  function museParse(text) {
    const t = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/```(?:json)?/gi, '');
    const a = t.indexOf('{');
    if (a < 0) return null;
    const b = matchBrace(t, a);
    for (const end of [b, t.lastIndexOf('}')]) {
      if (end <= a) continue;
      try {
        const j = JSON.parse(t.slice(a, end + 1));
        if (j && typeof j === 'object') return j;
      } catch (e) { /* 换个结尾再试 */ }
    }
    return null;
  }
  const sArr = (x) => (Array.isArray(x) ? x : []);
  const sStr = (x, n = 2000) => String(x ?? '').trim().slice(0, n);
  const sTags = (x) => sArr(x).map((t) => sStr(t, 12)).filter(Boolean).slice(0, 3);
  const MUSE_NORM = {
    voices: (x) => sArr(x).slice(0, 3).map((v, i) => ({
      type: sStr(v?.type, 8) || ['最适配', '最反差', '最戏剧'][i], tags: sTags(v?.tags), who: sStr(v?.who, 200), bond: sStr(v?.bond, 400),
      essay: sStr(v?.essay, 3000), pros: sStr(v?.pros, 600), cons: sStr(v?.cons, 600),
      openers: sArr(v?.openers).slice(0, 3).map((o) => ({ scene: sStr(o?.scene, 60), line: sStr(o?.line, 400) })).filter((o) => o.line),
    })).filter((v) => v.who || v.essay),
    hooks: (x) => sArr(x).slice(0, 6).map((h) => ({ name: sStr(h?.name, 30), how: sStr(h?.how, 600), spice: Math.max(1, Math.min(3, Math.round(Number(h?.spice) || 1))), tags: sTags(h?.tags) })).filter((h) => h.name),
    eggs: (x) => sArr(x).slice(0, 4).map((g) => ({ src: sStr(g?.src, 40), quote: sStr(g?.quote, 120), how: sStr(g?.how, 600) })).filter((g) => g.quote || g.how),
    vars: (x) => sArr(x).slice(0, 5).map((v) => ({ kind: sStr(v?.kind, 8), name: sStr(v?.name, 30), setting: sStr(v?.setting, 400), char: sStr(v?.char, 400), tags: sTags(v?.tags) })).filter((v) => v.name || v.setting),
  };
  // 没拿到能用的回答：分清是被拦下了、写到一半断了，还是答歪了
  function museFail(text, finish) {
    const f = String(finish || '').toLowerCase();
    const raw = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim();
    if (/filter|safety|prohibit|block|recitation/.test(f) || !raw) return { kind: 'block', raw };
    if (f === 'length' || f === 'max_tokens' || (raw.includes('{') && !raw.includes('}'))) return { kind: 'cut', raw };
    if (/抱歉|对不起|无法|不能(?:提供|协助|帮助|生成)|sorry|I can(?:'|’)t|I cannot|unable to/i.test(raw.slice(0, 200))) return { kind: 'block', raw };
    return { kind: 'odd', raw };
  }
  async function museAsk(store, sys, user) {
    const { text, finish } = await Judge.chat([{ role: 'system', content: sys }, { role: 'user', content: user }], Judge.apiFor('muse'), 300000, { temperature: 0.9 });
    const j = museParse(text);
    if (!j) {
      const e = new Error('museFail');
      e.muse = museFail(text, finish);
      throw e;
    }
    return j;
  }
  // 谱一曲（全部）/ 换一批（只换一块）/ 编曲（故事大纲）
  async function museRun(store, kind, repaint) {
    const av = muse.av;
    if (!av || muse.busy || muse.sec || muse.outBusy) return;
    if (!Judge.configuredFor('muse')) return toast('warning', Judge.missFor('muse'));
    const rec = museRec(store, av);
    if (kind !== 'all' && !rec?.res) return;
    if (kind === 'all') muse.busy = '小兔在谱曲…';
    else if (kind === 'out') muse.outBusy = true;
    else muse.sec = kind;
    muse.err = null;
    repaint();
    try {
      const ctxText = await museContext(store, av);
      const lex = `【参考词库】（可以从里面挑，也可以自己想；tags 尽量用这里的词）\n${museLexText()}`;
      if (kind === 'all') {
        const sel = { ...museSel(store) };
        sel.hooks = [...sel.hooks];
        const j = await museAsk(store, museSys(store, MUSE_FMT), `${ctxText}\n\n【她这次想要的方向】\n${museDirs(sel)}\n\n${lex}`);
        const res = { picked: {} };
        for (const r of MUSE_ROWS) res.picked[r.name] = sStr(j.picked?.[r.name], 30);
        for (const k of Object.keys(MUSE_NORM)) res[k] = MUSE_NORM[k](j[k]);
        if (!res.voices.length && !res.hooks.length) {
          const e = new Error('museFail');
          e.muse = { kind: 'odd', raw: JSON.stringify(j).slice(0, 300) };
          throw e;
        }
        store.muse[av] = { at: Date.now(), sel, res, out: null, model: String(Judge.apiFor('muse').model || '') };
        muse.essay = new Set();
        muse.arr = { v: 0, h: -1 };
      } else if (kind === 'out') {
        const v = rec.res.voices[muse.arr.v] || rec.res.voices[0];
        const h = rec.res.hooks[muse.arr.h];
        const len = rec.res.picked['篇幅'] || rec.sel.len || '一段故事';
        const size = len === '玩个梗' ? '前奏、主歌、尾声各 1～2 句，三四句话就够' : len === '长篇连载' ? '分成 5～8 段：前奏一段，主歌拆成几个阶段（part 写「主歌 · 一」「主歌 · 二」……），然后副歌、尾声；每段 3～5 句，写清楚这一段要发生什么、两人的感情走到哪一步' : '前奏、主歌、副歌、尾声四段，每段 2～4 句';
        const fmt = `只输出一个 JSON 对象，不要代码块，不要别的话：{"beats":[{"part":"前奏","text":"……"}]}\npart 用音乐的说法：前奏（开局）、主歌（慢慢展开）、副歌（高潮、转折）、尾声（结局落点）。${size}。尾声要落在「${rec.res.picked['尾声'] || '你觉得最合适的结局'}」上。`;
        const dirs = MUSE_ROWS.map((r) => `${r.name}：${rec.res.picked[r.name] || '你来定'}`).join('\n');
        const j = await museAsk(store, museSys(store, fmt), `${ctxText}\n\n【已经定好的方向】\n${dirs}\n\n【她挑的人设】${v.type}：${v.who}\n和 char 的关系：${v.bond}${v.tags.length ? `\n标签：${v.tags.join('、')}` : ''}\n\n【她挑的梗】${h ? `${h.name}：${h.how}` : '没挑，你看着用'}\n\n请按上面的人设${h ? '和梗' : ''}，给这张卡编一份故事大纲。`);
        const beats = sArr(j.beats).slice(0, 10).map((b) => ({ part: sStr(b?.part, 12), text: sStr(b?.text, 1200) })).filter((b) => b.text);
        if (!beats.length) {
          const e = new Error('museFail');
          e.muse = { kind: 'odd', raw: JSON.stringify(j).slice(0, 300) };
          throw e;
        }
        rec.out = { v: muse.arr.v, h: h ? muse.arr.h : -1, vt: v.type, hn: h?.name || '', beats, at: Date.now() };
      } else {
        const old = rec.res[kind] || [];
        const prev = kind === 'voices' ? old.map((v) => `${v.type}：${v.who}`) : kind === 'eggs' ? old.map((g) => g.quote) : old.map((x) => x.name);
        const dirs = MUSE_ROWS.map((r) => `${r.name}：${rec.res.picked[r.name] || '你来定'}`).join('\n') + `\n指定的梗：${hooksOf(rec.sel).join('、') || '没指定'}`;
        const fmt = MUSE_FMT.replace('只输出一个 JSON 对象', `这次只换「${MUSE_SEC[kind].split(' · ')[1]}」这一块，只输出 {"${kind}":[...]} 这一个字段（字段格式照下面），其他字段不要写。只输出一个 JSON 对象`);
        const j = await museAsk(store, museSys(store, fmt), `${ctxText}\n\n【已经定好的方向】\n${dirs}\n\n${lex}\n\n之前给过这些，这次换一批不一样的：${prev.join('；') || '无'}`);
        const got = MUSE_NORM[kind](j[kind]);
        if (!got.length) {
          const e = new Error('museFail');
          e.muse = museFail(JSON.stringify(j), '');
          throw e;
        }
        rec.res[kind] = got;
        rec.at = Date.now();
        if (kind === 'voices') {
          muse.essay = new Set();
          rec.out = null;
        }
        if (kind === 'hooks' && rec.out?.h >= 0) rec.out = null;
      }
      saveStore(store);
    } catch (e) {
      muse.err = e?.muse ? { ...e.muse, kind2: kind } : { kind: 'net', msg: errText(e), kind2: kind };
    }
    muse.busy = '';
    muse.sec = '';
    muse.outBusy = false;
    repaint();
  }

  // 复制一条点子：拼成一段纯文字
  const museCopyText = {
    voices: (v) => [`【${v.type}】${v.who}`, v.tags.length ? `标签：${v.tags.join('、')}` : '', v.bond ? `关系：${v.bond}` : '', v.pros ? `\n优点：${v.pros}` : '', v.cons ? `缺点：${v.cons}` : '', v.openers.length ? '\n开场白：\n' + v.openers.map((o) => `· ${o.scene ? `［${o.scene}］` : ''}${o.line}`).join('\n') : '', v.essay ? `\n为什么这样定：\n${v.essay}` : ''].filter(Boolean).join('\n'),
    hooks: (h) => `【${h.name}】${'🌶️'.repeat(h.spice)}${h.tags.length ? ` ${h.tags.join('、')}` : ''}\n${h.how}`,
    eggs: (g) => `「${g.quote}」${g.src ? `——${g.src}` : ''}\n${g.how}`,
    vars: (v) => `【${v.kind ? v.kind + ' · ' : ''}${v.name}】${v.setting}${v.char ? `\n${v.char}` : ''}`,
  };
  const copyChip = (text) => el('span', {
    className: 'xfw-musecopy', textContent: '📋', title: '复制',
    onclick: async (ev) => {
      ev.stopPropagation();
      const ok = await copyText(text);
      toast(ok ? 'success' : 'warning', ok ? '复制好啦' : '没复制上，长按文字自己复制吧');
    },
    style: { cursor: 'pointer', fontSize: '0.85em', padding: '1px 6px', borderRadius: '8px', border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none', lineHeight: '1.5' },
  });

  // ---------- 灵感页本体（问小兔 → 小兔给灵感） ----------
  function museView(box, card, store, repaint) {
    const sel = museSel(store);
    const ACC = 'var(--SmartThemeQuoteColor, #c8885a)';
    const BD = 'var(--SmartThemeBorderColor, #666)';
    if (!muse.av || charIndex(muse.av) < 0) {
      muse.av = currentCardAvatar() || '';
      muse.from = muse.av ? 'cur' : '';
    }
    const sm = { fontSize: '0.82em', padding: '3px 10px' };
    const wrap = el('div', { className: 'xfw-muse', style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    box.append(wrap);

    // 卡
    const c = muse.av ? chars()[charIndex(muse.av)] : null;
    const rvN = (() => {
      const R = rvOf(store);
      return (R.c[muse.av] ? 1 : 0) + Object.keys(R.s[muse.av] || {}).length;
    })();
    const cardRow = el('div', { className: 'xfw-musecard', style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 10px', borderRadius: '12px', border: `1px solid ${BD}` } });
    if (c) {
      const pic = img(thumbUrl('avatar', c.avatar), '38px');
      pic.style.height = '50px';
      cardRow.append(pic, el('div', { style: { flex: '1', minWidth: '0' } }, [
        el('b', { textContent: c.name, style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
        muted(`${{ cur: '当前的卡', draw: '抽到的卡', pick: '你换的卡' }[muse.from] || '这张卡'}${rvN ? ` · 有 ${rvN} 篇玩后感` : ''}`, { fontSize: '0.75em' }),
      ]));
    } else cardRow.append(bunSay('先挑一张卡，小兔再陪你想～', { flex: '1', fontSize: '0.85em' }));
    cardRow.append(chip(muse.pickOpen ? '收起' : '换一张', muse.pickOpen, () => { muse.pickOpen = !muse.pickOpen; muse.q = ''; repaint(); }, sm));
    wrap.append(cardRow);
    if (muse.pickOpen) {
      const q = el('input', { className: 'text_pole', type: 'search', placeholder: '搜卡名…', value: muse.q, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
      const res = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } });
      const fillRes = () => {
        res.innerHTML = '';
        const k = muse.q.trim().toLowerCase();
        const list = cardList().filter((x) => !k || x.name.toLowerCase().includes(k)).sort((a, b) => b.last - a.last).slice(0, 8);
        if (!list.length) res.append(bunSay('小兔没找到…换个词试试？', { fontSize: '0.8em', opacity: '0.7' }));
        for (const x of list) {
          res.append(el('div', {
            onclick: () => { muse.av = x.avatar; muse.from = 'pick'; muse.pickOpen = false; muse.err = null; muse.essay = new Set(); repaint(); },
            style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 6px', borderRadius: '8px', cursor: 'pointer', border: `1px solid ${x.avatar === muse.av ? ACC : 'transparent'}` },
          }, [img(thumbUrl('avatar', x.avatar), '28px'), el('span', { textContent: x.name, style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.9em' } }), muted(ago(x.last), { fontSize: '0.72em' })]));
        }
      };
      q.addEventListener('input', () => { muse.q = q.value; fillRes(); });
      fillRes();
      wrap.append(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px', borderRadius: '12px', border: `1px dashed ${BD}` } }, [q, res]));
    }
    if (!c) return;

    // 指定一个梗：可以选好几个，点一下选上、再点一下取消；面板不会自己关
    const hooks = sel.hooks;
    const hookHead = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } });
    let fillHooks = () => {};
    const paintHookHead = () => {
      hookHead.innerHTML = '';
      hookHead.append(
        chip(`指定梗${hooks.length ? ` · ${hooks.length}` : ''} ${muse.hookOpen ? '▴' : '▾'}`, muse.hookOpen, () => { muse.hookOpen = !muse.hookOpen; muse.hookQ = ''; repaint(); }, { ...sm, borderStyle: hooks.length ? 'solid' : 'dashed' }),
        ...(hooks.length ? hooks.map((w) => chip(`${w} ×`, true, () => toggleHook(w), sm)) : [muted('可以不指定，小兔自己想', { fontSize: '0.75em' })]),
      );
    };
    const toggleHook = (w) => {
      const i = hooks.indexOf(w);
      if (i >= 0) hooks.splice(i, 1);
      else hooks.push(w);
      saveStore(store);
      paintHookHead();
      fillHooks();
    };
    paintHookHead();
    wrap.append(hookHead);
    if (muse.hookOpen) {
      const q = el('input', { className: 'text_pole', type: 'search', placeholder: '搜梗，或者直接写一个…', value: muse.hookQ, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
      const list = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
      fillHooks = () => {
        list.innerHTML = '';
        const k = muse.hookQ.trim();
        if (k) {
          const hits = Object.values(MUSE_LEX).flatMap((v) => v.split(' ')).filter((w, i, a) => w.includes(k) && a.indexOf(w) === i).slice(0, 40);
          const mine = k.slice(0, 16);
          list.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
            ...hits.map((w) => chip(w, hooks.includes(w), () => toggleHook(w), sm)),
            hits.includes(mine) ? null : chip(hooks.includes(mine) ? `「${mine}」✓` : `就用「${mine}」`, hooks.includes(mine), () => toggleHook(mine), { ...sm, borderStyle: 'dashed' }),
          ].filter(Boolean)));
          return;
        }
        for (const g of ['剧情', '金手指', '人设', '背景', '结构']) {
          const open = muse.hookFold.has(g);
          const n = lexOf(g).filter((w) => hooks.includes(w)).length;
          list.append(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } }, [
            el('div', {
              textContent: `${open ? '▾' : '▸'} ${g}${n ? ` · 选了 ${n}` : ''}`,
              onclick: () => { if (open) muse.hookFold.delete(g); else muse.hookFold.add(g); fillHooks(); },
              style: { fontSize: '0.8em', fontWeight: 'bold', opacity: '0.75', cursor: 'pointer', userSelect: 'none' },
            }),
            open ? el('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap', paddingLeft: '12px' } }, lexOf(g).map((w) => chip(w, hooks.includes(w), () => toggleHook(w), { fontSize: '0.78em', padding: '2px 9px' }))) : null,
          ].filter(Boolean)));
        }
      };
      q.addEventListener('input', () => { muse.hookQ = q.value; fillHooks(); });
      fillHooks();
      wrap.append(el('div', { className: 'xfw-musehooks', style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', borderRadius: '12px', border: `1px dashed ${BD}` } }, [
        q, list, muted('可以选好几个，再点一下就取消；选好了点上面的「指定梗 ▴」收起来', { fontSize: '0.72em' }),
      ]));
    }

    // 五排：和声、旋律、篇幅、节奏、尾声（每排单选，不选交给小兔）
    const rows = el('div', { className: 'xfw-muserows', style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
    for (const r of MUSE_ROWS) {
      const cur = sel[r.id];
      const it = r.items.find((x) => x.n === cur);
      // 标题一列，选项一列：选项折到第二行也对齐在标题右边，不会跑到最左边
      const right = el('div', { style: { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '6px' } }, [
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, r.items.map((x) => sChip(x.n, cur === x.n, r.color, () => {
          sel[r.id] = cur === x.n ? '' : x.n;
          if (r.id === 'harm') sel.harm2 = '';
          saveStore(store);
          repaint();
        }, sm))),
      ]);
      if (it?.kids) {
        right.append(el('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' } }, [
          el('span', { textContent: '›', style: { opacity: '0.4' } }),
          ...it.kids.map((k) => sChip(k, sel.harm2 === k, r.color, () => { sel.harm2 = sel.harm2 === k ? '' : k; saveStore(store); repaint(); }, { fontSize: '0.78em', padding: '2px 9px' })),
        ]));
      }
      if (it?.hint) right.append(muted(it.hint, { fontSize: '0.72em', marginTop: '-2px', paddingLeft: '4px' }));
      rows.append(el('div', { className: 'xfw-muserow', style: { display: 'flex', gap: '8px', alignItems: 'flex-start' } }, [
        el('span', { textContent: r.name, style: { fontSize: '0.8em', fontWeight: 'bold', color: r.color, width: '2.3em', flexShrink: '0', paddingTop: '0.45em', lineHeight: '1.3' } }),
        right,
      ]));
    }
    wrap.append(rows);

    // 世界书：开关 + 一条条勾
    const pref = wbPref(store, muse.av);
    const loaded = muse.books?.av === muse.av;
    if (pref.on && !loaded) loadMuseBooks(muse.av).then(() => { if (box.isConnected) repaint(); }).catch(() => { muse.books = { av: muse.av, list: [] }; });
    const picked = loaded ? wbPicked(store, muse.av) : [];
    const total = loaded ? muse.books.list.reduce((n, b) => n + b.entries.length, 0) : 0;
    const chars2 = picked.reduce((n, x) => n + x.e.len, 0);
    const fmtN = (n) => (n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n));
    const wbLine = el('div', { className: 'xfw-musewb', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, [
      chip(`📖 带上世界书${pref.on ? '' : '（关）'}`, pref.on, () => { pref.on = !pref.on; saveStore(store); repaint(); }, sm),
      pref.on ? muted(!loaded ? '小兔在翻世界书…' : total ? `已选 ${picked.length} / ${total} 条 · 约 ${fmtN(chars2)} 字` : '这张卡没有绑世界书', { fontSize: '0.75em', flex: '1' }) : muted('只看卡的设定', { fontSize: '0.75em', flex: '1' }),
      pref.on && total ? linkText(muse.wbOpen ? '收起' : '挑条目 ›', () => { muse.wbOpen = !muse.wbOpen; repaint(); }) : null,
    ].filter(Boolean));
    wrap.append(wbLine);
    if (pref.on && loaded && total && muse.wbOpen) {
      const panel = el('div', { className: 'xfw-musewbpanel', style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', borderRadius: '12px', border: `1px dashed ${BD}` } });
      const setAll = (fn) => {
        for (const b of muse.books.list) pref.books[b.name] = b.entries.filter(fn).map((e) => e.id);
        saveStore(store);
        repaint();
      };
      const nsfwOn = picked.filter((x) => x.e.nsfw).length;
      panel.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
        chip('全选', false, () => setAll(() => true), sm),
        chip('只选打开的', false, () => setAll((e) => e.on), sm),
        chip('全不选', false, () => setAll(() => false), sm),
        chip(`整条去掉 🔞${nsfwOn ? ` · ${nsfwOn}` : ''}`, false, () => {
          for (const b of muse.books.list) pref.books[b.name] = b.entries.filter((e) => pickedIn(pref, b.name, e) && !e.nsfw).map((e) => e.id);
          saveStore(store);
          repaint();
        }, sm),
      ]));
      if (nsfwOn) {
        panel.append(muted(tameMode(store) === 'cut'
          ? '🔞 条目留着，发之前只去掉露骨的句子；每条后面写着去掉了几句。'
          : '🔞 条目里也有正经设定？把下面的「露骨的词」换成「整句去掉」，只去掉露骨的那几句，人设留着。', { fontSize: '0.72em', lineHeight: '1.5' }));
      }
      const listBox = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
      const cutMode = tameMode(store) === 'cut';
      const fillWb = () => {
        listBox.innerHTML = '';
        const k = muse.wbQ.trim().toLowerCase();
        for (const b of muse.books.list) {
          const ents = b.entries.filter((e) => !k || `${e.title} ${e.keys.join(' ')}`.toLowerCase().includes(k));
          if (!ents.length) continue;
          const on = b.entries.filter((e) => pickedIn(pref, b.name, e)).length;
          const fold = muse.wbFold.has(b.name) && !k;
          listBox.append(el('div', {
            textContent: `${fold ? '▸' : '▾'} ${b.name} · 已选 ${on} / ${b.entries.length}`,
            onclick: () => { if (fold) muse.wbFold.delete(b.name); else muse.wbFold.add(b.name); fillWb(); },
            style: { fontSize: '0.82em', fontWeight: 'bold', cursor: 'pointer', userSelect: 'none' },
          }));
          if (fold) continue;
          for (const e of ents) {
            const box2 = el('input', { type: 'checkbox', checked: pickedIn(pref, b.name, e), style: { margin: '2px 0 0', flexShrink: '0' } });
            box2.addEventListener('change', () => {
              const ids = new Set(b.entries.filter((x) => pickedIn(pref, b.name, x)).map((x) => x.id));
              if (box2.checked) ids.add(e.id);
              else ids.delete(e.id);
              pref.books[b.name] = [...ids];
              saveStore(store);
              const got = wbPicked(store, muse.av);
              const sum = wbLine.querySelector('div');
              if (sum) sum.textContent = `已选 ${got.length} / ${total} 条 · 约 ${fmtN(got.reduce((n, x) => n + x.e.len, 0))} 字`;
            });
            listBox.append(el('label', { className: 'xfw-musewbrow', style: { display: 'flex', gap: '8px', alignItems: 'flex-start', fontSize: '0.85em', paddingLeft: '10px', cursor: 'pointer', opacity: e.on ? '1' : '0.65' } }, [
              box2,
              el('div', { style: { flex: '1', minWidth: '0' } }, [
                el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
                  el('span', { textContent: e.title || '（没名字的条目）', style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
                  e.nsfw ? el('span', { textContent: '🔞', title: '小兔觉得这条可能露骨', style: { flexShrink: '0' } }) : null,
                  cutMode && (e.cutN ??= cutNsfw(e.content).cut) ? el('span', { className: 'xfw-musewbcut', textContent: `去掉 ${e.cutN} 句`, style: { fontSize: '0.75em', opacity: '0.7', flexShrink: '0', color: 'var(--SmartThemeQuoteColor, #c8885a)' } }) : null,
                  e.constant ? el('span', { textContent: '常驻', style: { fontSize: '0.75em', opacity: '0.6', flexShrink: '0' } }) : null,
                  el('span', { textContent: `${e.len} 字`, style: { fontSize: '0.75em', opacity: '0.55', flexShrink: '0' } }),
                ].filter(Boolean)),
                e.keys.length ? el('div', { textContent: e.keys.slice(0, 4).join('、'), style: { fontSize: '0.75em', opacity: '0.55', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }) : null,
              ].filter(Boolean)),
            ]));
          }
        }
      };
      if (total > 15) {
        const q = el('input', { className: 'text_pole', type: 'search', placeholder: '搜条目名、关键词…', value: muse.wbQ, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
        q.addEventListener('input', () => { muse.wbQ = q.value; fillWb(); });
        panel.append(q);
      }
      fillWb();
      panel.append(listBox, muted('勾过的按卡记住，下次还是这些。选得特别多的话小兔会慢一点，太长也可能报错，少勾几条就好。', { fontSize: '0.72em', lineHeight: '1.5' }));
      wrap.append(panel);
    }

    // 遮掉再发、小兔的设定
    wrap.append(el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, [
      capsule(TAME_OPTS, tameMode(store), (k) => { pickTame(store, k); saveStore(store); repaint(); }, { cls: 'xfw-musetame', size: '0.78em', pad: '3px 9px' }),
      el('span', { style: { flex: '1' } }),
      linkText('⚙ 小兔的设定 ›', () => showMusePreset(card, () => showGacha(card))),
    ]));

    // 即兴 + 谱一曲
    const rec = museRec(store, muse.av);
    const dice = () => {
      const r = (a) => a[Math.floor(Math.random() * a.length)];
      for (const row of MUSE_ROWS) sel[row.id] = r(row.items).n;
      const h = MUSE_ROWS[0].items.find((x) => x.n === sel.harm);
      sel.harm2 = h?.kids && Math.random() < 0.75 ? r(h.kids) : '';
      saveStore(store);
      repaint();
    };
    wrap.append(el('div', { style: { display: 'flex', gap: '8px' } }, [
      btn('🎲 即兴', dice, { padding: '9px 14px', flexShrink: '0' }),
      btn(muse.busy || (rec ? '小兔，重新谱一曲' : '小兔，谱一曲'), () => museRun(store, 'all', repaint), { flex: '1', textAlign: 'center', fontWeight: 'bold', padding: '9px' }),
    ]));
    if (muse.busy) wrap.append(muted('要写一会儿，大概二三十秒～', { fontSize: '0.75em', textAlign: 'center' }));
    else if (rec) wrap.append(muted('会盖掉上次的结果', { fontSize: '0.72em', textAlign: 'right', marginTop: '-6px' }));

    // 没拿到结果
    if (muse.err) wrap.append(museErrBox(store, repaint));
    if (rec?.res) wrap.append(museResult(store, rec, repaint));
  }

  function museErrBox(store, repaint) {
    const E = muse.err;
    const pref = wbPref(store, muse.av);
    const nsfwOn = pref.on ? wbPicked(store, muse.av).filter((x) => x.e.nsfw).length : 0;
    const again = () => museRun(store, E.kind2 || 'all', repaint);
    const kids = [];
    if (E.kind === 'block') kids.push(bunSay('小兔被拦下来了…副 API 那边的内容审核没让它回答。', { fontWeight: 'bold', fontSize: '0.88em' }));
    else if (E.kind === 'cut') kids.push(bunSay('小兔写到一半被截断了，可能是资料太长、或者回答太长。', { fontSize: '0.88em' }));
    else if (E.kind === 'odd') kids.push(bunSay('小兔回的格式歪了，工作台排不出来。', { fontSize: '0.88em' }));
    else kids.push(bunSay('小兔没连上：' + (E.msg || '不知道哪里出错了'), { fontSize: '0.88em' }));
    const acts = [];
    if (nsfwOn) {
      acts.push(btn(`整条去掉 🔞 再试（${nsfwOn} 条）`, () => {
        for (const b of muse.books.list) pref.books[b.name] = b.entries.filter((e) => pickedIn(pref, b.name, e) && !e.nsfw).map((e) => e.id);
        saveStore(store);
        again();
      }, { padding: '5px 10px', fontSize: '0.85em' }));
    }
    if (tameMode(store) !== 'cut' && E.kind !== 'net') acts.push(btn('整句去掉再试', () => { store.ai.tame = 'cut'; saveStore(store); again(); }, { padding: '5px 10px', fontSize: '0.85em' }));
    if (E.kind === 'cut' && pref.on) acts.push(btn('少带点世界书', () => { muse.wbOpen = true; muse.err = null; repaint(); }, { padding: '5px 10px', fontSize: '0.85em' }));
    acts.push(btn('再试一次', again, { padding: '5px 10px', fontSize: '0.85em' }));
    kids.push(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, acts));
    if (E.raw) kids.push(el('details', { style: { fontSize: '0.75em', opacity: '0.75' } }, [el('summary', { textContent: '它回了什么' }), el('div', { textContent: E.raw.slice(0, 600), style: { whiteSpace: 'pre-wrap', lineHeight: '1.5', paddingTop: '4px' } })]));
    return el('div', { className: 'xfw-museerr', style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', borderRadius: '12px', border: '1px dashed var(--warning, #c0563f)' } }, kids);
  }

  // 结果：小兔替你定的、声部、副歌、装饰音、变奏、编曲
  function museResult(store, rec, repaint) {
    const R = rec.res;
    const BD = 'var(--SmartThemeBorderColor, #666)';
    const ACC = 'var(--SmartThemeQuoteColor, #c8885a)';
    const out = el('div', { className: 'xfw-museres', style: { display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '4px' } });
    const mine = MUSE_ROWS.map((r) => rec.sel[r.id] ? `${rec.sel[r.id]}${r.id === 'harm' && rec.sel.harm2 ? `（${rec.sel.harm2}）` : ''}` : '').filter(Boolean);
    const auto = MUSE_ROWS.filter((r) => !rec.sel[r.id] && R.picked[r.name]).map((r) => [r.name, R.picked[r.name]]);
    out.append(el('div', { className: 'xfw-musenote', style: { fontSize: '0.8em', lineHeight: '1.6', padding: '8px 10px', borderRadius: '10px', background: 'rgba(127,127,127,0.08)' } }, [
      bunSay(`${fmtDay(rec.at)} 谱的 · ${mine.length ? '照着「' + mine.join(' · ') + '」想的' : '方向全交给小兔'}${hooksOf(rec.sel).length ? ` · 梗：${hooksOf(rec.sel).join('、')}` : ''}`, { fontSize: '1em' }),
      auto.length ? el('div', { className: 'xfw-museauto', style: { opacity: '0.75', display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '2px' } }, [
        el('div', { textContent: '没选的小兔替你定了：' }),
        ...auto.map(([n, v]) => el('div', { style: { display: 'flex', gap: '0.4em' } }, [el('b', { textContent: `${n} ·`, style: { fontWeight: '600', flexShrink: '0' } }), el('span', { textContent: v })])),
      ]) : null,
    ].filter(Boolean)));
    const tagRow = (tags) => (tags.length ? el('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } }, tags.map((t) => colorTag(t, null))) : null);
    const section = (key, body) => {
      const busy = muse.sec === key;
      return el('div', { className: `xfw-musesec xfw-muse-${key}`, style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', borderRadius: '14px', border: `1px solid ${BD}` } }, [
        el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, [
          el('b', { textContent: MUSE_SEC[key].split(' · ')[0], style: { fontSize: '1em' } }),
          el('span', { textContent: MUSE_SEC[key].split(' · ')[1], style: { fontSize: '0.78em', opacity: '0.6', flex: '1' } }),
        ]),
        ...body,
        el('div', { style: { textAlign: 'right', fontSize: '0.8em' } }, [busy ? el('span', { textContent: '小兔在换…', style: { opacity: '0.6' } }) : linkText('换一批 ↻', () => museRun(store, key, repaint))]),
      ]);
    };
    const item = (kids, extra = {}) => el('div', { className: 'xfw-museitem', style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px', borderRadius: '10px', border: `1px dashed ${BD}`, ...extra } }, kids);
    const line = (t, s = {}) => el('div', { textContent: t, style: { fontSize: '0.88em', lineHeight: '1.7', whiteSpace: 'pre-wrap', wordBreak: 'break-word', ...s } });

    // 声部
    out.append(section('voices', R.voices.map((v, i) => {
      const open = muse.essay.has(i);
      const essay = el('div', {
        className: 'xfw-museessay', textContent: v.essay,
        onclick: () => { if (open) muse.essay.delete(i); else muse.essay.add(i); repaint(); },
        style: { fontSize: '0.88em', lineHeight: '1.75', whiteSpace: 'pre-wrap', cursor: 'pointer', ...(open ? {} : { overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: '2', WebkitBoxOrient: 'vertical' }) },
      });
      return item([
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
          el('span', { textContent: v.type, style: { fontSize: '0.75em', padding: '1px 8px', borderRadius: '999px', background: ACC, color: 'var(--wbm-on-accent, #fff)', flexShrink: '0' } }),
          el('b', { textContent: v.who, style: { flex: '1', minWidth: '0', fontSize: '0.92em', lineHeight: '1.5' } }),
          copyChip(museCopyText.voices(v)),
        ]),
        tagRow(v.tags),
        v.bond ? line(`和 char：${v.bond}`, { opacity: '0.85' }) : null,
        v.pros ? line(`👍 ${v.pros}`) : null,
        v.cons ? line(`🤔 ${v.cons}`) : null,
        v.openers.length ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } }, [
          el('div', { textContent: '开场白', style: { fontSize: '0.75em', opacity: '0.6' } }),
          ...v.openers.map((o) => el('div', { className: 'xfw-museopener', style: { display: 'flex', gap: '6px', alignItems: 'flex-start' } }, [
            el('div', { style: { flex: '1', minWidth: '0', fontSize: '0.88em', lineHeight: '1.6' } }, [
              o.scene ? el('span', { textContent: `［${o.scene}］`, style: { opacity: '0.6' } }) : null,
              o.line,
            ].filter(Boolean)),
            copyChip(o.line),
          ])),
        ]) : null,
        // 最后是小作文：小兔解释为什么这样定这一整个人设
        v.essay ? el('div', { className: 'xfw-museessaybox', style: { display: 'flex', flexDirection: 'column', gap: '4px', paddingTop: '8px', borderTop: `1px dashed ${BD}` } }, [
          el('div', { textContent: '为什么这样定', style: { fontSize: '0.75em', opacity: '0.6' } }),
          essay,
          el('div', { style: { fontSize: '0.75em', textAlign: 'right' } }, [linkText(open ? '收起小作文 ▴' : '展开小作文 ▾', () => { if (open) muse.essay.delete(i); else muse.essay.add(i); repaint(); })]),
        ]) : null,
      ].filter(Boolean));
    })));
    // 副歌
    out.append(section('hooks', R.hooks.map((h) => item([
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
        el('b', { textContent: h.name, style: { fontSize: '0.95em' } }),
        el('span', { textContent: '🌶️'.repeat(h.spice), title: `狗血程度 ${h.spice}`, style: { fontSize: '0.8em', flex: '1' } }),
        copyChip(museCopyText.hooks(h)),
      ]),
      tagRow(h.tags),
      line(h.how),
    ].filter(Boolean)))));
    // 装饰音
    out.append(section('eggs', R.eggs.map((g) => item([
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'flex-start' } }, [
        el('div', { className: 'xfw-musequote', style: { flex: '1', minWidth: '0', fontSize: '0.88em', lineHeight: '1.6', padding: '2px 0 2px 10px', borderLeft: `3px solid ${ACC}`, borderRadius: '0' } }, [
          `「${g.quote}」`,
          g.src ? el('div', { textContent: `—— ${g.src}`, style: { fontSize: '0.85em', opacity: '0.6' } }) : null,
        ].filter(Boolean)),
        copyChip(museCopyText.eggs(g)),
      ]),
      line(g.how),
    ]))));
    // 变奏
    out.append(section('vars', R.vars.map((v) => item([
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
        v.kind ? el('span', { textContent: v.kind, style: { fontSize: '0.72em', padding: '1px 7px', borderRadius: '999px', border: `1px solid ${ACC}`, flexShrink: '0' } }) : null,
        el('b', { textContent: v.name, style: { flex: '1', minWidth: '0', fontSize: '0.92em' } }),
        copyChip(museCopyText.vars(v)),
      ].filter(Boolean)),
      tagRow(v.tags),
      line(v.setting),
      v.char ? line(`char：${v.char}`, { opacity: '0.85' }) : null,
    ].filter(Boolean)))));

    // 编曲：挑一个人设（梗可挑可不挑），让小兔写故事大纲
    const O = rec.out;
    const arrKids = [
      el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, [
        el('b', { textContent: '编曲' }),
        el('span', { textContent: '故事大纲', style: { fontSize: '0.78em', opacity: '0.6', flex: '1' } }),
      ]),
      el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        el('span', { textContent: '人设', style: { fontSize: '0.78em', opacity: '0.65' } }),
        ...R.voices.map((v, i) => chip(v.type, muse.arr.v === i, () => { muse.arr.v = i; repaint(); }, { fontSize: '0.8em', padding: '3px 10px' })),
      ]),
      R.hooks.length ? el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        el('span', { textContent: '梗', style: { fontSize: '0.78em', opacity: '0.65' } }),
        ...R.hooks.map((h, i) => chip(h.name, muse.arr.h === i, () => { muse.arr.h = muse.arr.h === i ? -1 : i; repaint(); }, { fontSize: '0.8em', padding: '3px 10px' })),
      ]) : null,
      btn(muse.outBusy ? '小兔在编曲…' : O ? '重新编曲' : '开始编曲', () => museRun(store, 'out', repaint), { textAlign: 'center', padding: '8px', fontWeight: 'bold' }),
    ];
    if (O) {
      arrKids.push(el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
        muted(`用「${O.vt}」${O.hn ? ` · 梗：${O.hn}` : ''}编的`, { fontSize: '0.75em', flex: '1' }),
        copyChip(O.beats.map((b) => `【${b.part}】${b.text}`).join('\n')),
      ]));
      for (const b of O.beats) {
        arrKids.push(el('div', { className: 'xfw-musebeat', style: { display: 'flex', gap: '10px', alignItems: 'flex-start' } }, [
          el('span', { textContent: b.part || '·', style: { fontSize: '0.75em', fontWeight: 'bold', color: ACC, width: '4.2em', flexShrink: '0', paddingTop: '3px' } }),
          line(b.text, { flex: '1', minWidth: '0' }),
        ]));
      }
    }
    out.append(el('div', { className: 'xfw-musesec xfw-musearr', style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', borderRadius: '14px', border: `1px solid ${BD}` } }, arrKids.filter(Boolean)));
    return out;
  }

  // ---------- 小兔的设定：每条能勾、能展开改，输出格式那条锁着（灵感和整理各一套，画法一样） ----------
  function showMusePreset(card, back) {
    showPresetPage(card, back, {
      title: '小兔的设定', pre: musePre, mods: MUSE_MODS, fmt: MUSE_FMT, fmtTitle: '04 输出格式',
      intro: '这是小兔给你想灵感时的「设定」。每条都能关、能改，改坏了点「恢复默认」。',
      fmtNote: '工作台要靠它把小兔的回答排成一块块卡片，所以锁着。',
      addPh: '想让小兔多注意点什么，写在这里…（比如：我更喜欢慢热、别太快确定关系）',
    });
  }
  function showOrgPreset(card, back) {
    showPresetPage(card, back, {
      title: '整理用的小兔设定', pre: orgPre, mods: ORG_MODS, fmtTitle: '04 规则和输出格式',
      fmt: '小兔分类：按标签表一组一组挑词、拿不准的写原因、新词放进 new，输出 {"cards":[{"i":1,"tags":{…},"unsure":{…},"new":[…],"why":"简介","tease":"悬念"}]}\n写简介和悬念：{"cards":[{"i":1,"sum":"简介","tease":"悬念"}]}\n这一趟不写简介（或悬念）时，那一条设定不发。',
      intro: '小兔分类、写简介、写悬念时用的「设定」，三处共用。每条都能关、能改；某些卡老被拦（道歉），可以在这里换个说法，改坏了点「恢复默认」。',
      fmtNote: '工作台要按它把标签、简介、悬念存回每张卡，所以锁着。',
      addPh: '想让小兔多注意点什么，写在这里…（比如：悬念别写得像广告词）',
    });
  }
  function showPresetPage(card, back, o) {
    card.innerHTML = '';
    header(card, o.title, back);
    const store = loadStore();
    const P2 = o.pre(store);
    const box = scrollBox();
    box.style.gap = '10px';
    card.append(box);
    const open = new Set();
    let tmr = 0;
    const save = () => {
      clearTimeout(tmr);
      tmr = setTimeout(() => saveStore(store), 400);
    };
    const paint = () => {
      const y = box.scrollTop;
      box.innerHTML = '';
      box.append(bunSay(o.intro, { fontSize: '0.85em', lineHeight: '1.6' }));
      for (const m of o.mods) {
        const cur = modIn(P2, m);
        const isOpen = open.has(m.id);
        const cb = el('input', { type: 'checkbox', checked: cur.on, style: { margin: '0', flexShrink: '0' } });
        cb.addEventListener('click', (ev) => ev.stopPropagation());
        cb.addEventListener('change', () => { P2.mods[m.id] = { ...(P2.mods[m.id] || {}), on: cb.checked }; saveStore(store); paint(); });
        const kids = [el('div', {
          onclick: () => { if (isOpen) open.delete(m.id); else open.add(m.id); paint(); },
          style: { display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' },
        }, [
          cb,
          el('b', { textContent: m.n, style: { flex: '1', fontSize: '0.92em', opacity: cur.on ? '1' : '0.5' } }),
          cur.changed ? el('span', { textContent: '改过', style: { fontSize: '0.72em', opacity: '0.6' } }) : null,
          el('span', { textContent: isOpen ? '▾' : '›', style: { opacity: '0.6' } }),
        ].filter(Boolean))];
        if (isOpen) {
          const ta = el('textarea', { className: 'text_pole', rows: 8, value: cur.text, style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.6', fontSize: '0.88em' } });
          ta.addEventListener('input', () => { P2.mods[m.id] = { ...(P2.mods[m.id] || {}), text: ta.value }; save(); });
          kids.push(ta, el('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, [
            smallBtn('恢复默认', () => { P2.mods[m.id] = { on: cur.on }; saveStore(store); paint(); }, { opacity: '0.8' }),
          ]));
        }
        box.append(el('div', { className: 'xfw-musemod xfw-boxrow', style: { flexDirection: 'column', alignItems: 'stretch', gap: '8px' } }, kids));
      }
      // 输出格式：锁着
      const fOpen = open.has('fmt');
      box.append(el('div', { className: 'xfw-musemod xfw-boxrow', style: { flexDirection: 'column', alignItems: 'stretch', gap: '8px' } }, [
        el('div', { onclick: () => { if (fOpen) open.delete('fmt'); else open.add('fmt'); paint(); }, style: { display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' } }, [
          el('span', { textContent: '🔒', style: { flexShrink: '0' } }),
          el('b', { textContent: o.fmtTitle, style: { flex: '1', fontSize: '0.92em' } }),
          el('span', { textContent: '不能关', style: { fontSize: '0.72em', opacity: '0.6' } }),
          el('span', { textContent: fOpen ? '▾' : '›', style: { opacity: '0.6' } }),
        ]),
        fOpen ? el('div', { textContent: o.fmt, style: { fontSize: '0.78em', opacity: '0.7', whiteSpace: 'pre-wrap', lineHeight: '1.55', wordBreak: 'break-all' } }) : null,
        fOpen ? muted(o.fmtNote, { fontSize: '0.75em' }) : null,
      ].filter(Boolean)));
      // 自定义补充
      const add = el('textarea', { className: 'text_pole', rows: 4, value: P2.add, placeholder: o.addPh, style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.6', fontSize: '0.88em' } });
      add.addEventListener('input', () => { P2.add = add.value; save(); });
      box.append(el('div', { className: 'xfw-musemod xfw-boxrow', style: { flexDirection: 'column', alignItems: 'stretch', gap: '8px' } }, [el('b', { textContent: '✎ 自定义补充', style: { fontSize: '0.92em' } }), add]));
      box.scrollTop = y;
    };
    paint();
  }

  function showGacha(card) {
    card.innerHTML = '';
    // 三页各是各的：抽卡 / 问小兔 / 给灵感；从抽卡页最下面那行进灵感的，返回时回抽卡
    const kind = gacha.mode !== 'ai' ? 'draw' : gacha.sub === 'muse' ? 'muse' : 'ask';
    const lamp = kind === 'muse' ? ico('bulb') : null;
    if (lamp) Object.assign(lamp.style, { width: '1.1em', height: '1.1em', marginRight: '4px', verticalAlign: '-0.15em' });
    header(card, { draw: [moonIcon(), '抽卡'], ask: [bunIcon(), '问小兔'], muse: [lamp, '给灵感'] }[kind], () => {
      if (gacha.from !== 'draw') return showHome(card);
      gacha.from = '';
      gacha.mode = 'draw';
      return showGacha(card);
    });
    holdPool(kind === 'draw' ? 'draw' : 'ask');
    const store = loadStore();
    const gs = gstate(store);
    const all = cardList();
    const box = scrollBox();
    box.style.gap = '10px';
    card.append(box);
    // 简介：有了简介 AI 才知道每张卡讲什么；没有的可以先让 AI 写（一批批，写一次存下来）
    const sumLine = () => {
      const S = sums(store);
      const live = new Set(all.map((c) => c.avatar));
      for (const av of Object.keys(S)) if (!live.has(av)) delete S[av];
      const miss = all.filter((c) => !S[c.avatar] && !isSkipped(store, c.avatar)).map((c) => c.avatar);
      const size = Math.min(batchOf(store) || SUM_BATCH, SUM_BATCH);
      const kids = [];
      if (sumRun.on) {
        kids.push(el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
          bunSay(`小兔在写简介 ${sumRun.done}/${sumRun.total}…`, { flex: '1', fontSize: '0.8em', opacity: '0.8' }),
          btn(sumRun.stop ? '停下中…' : '停', () => { sumRun.stop = true; paint(); }, { padding: '4px 12px' }),
        ]));
      } else if (miss.length) {
        kids.push(bunSay(`还有 ${miss.length} 张卡没有简介，小兔不知道它们讲什么。先让小兔读一遍？`, { fontSize: '0.8em', opacity: '0.85' }));
        kids.push(el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, [
          btn(`📝 写简介`, async () => {
            if (!Judge.configuredFor('sum')) return toast('warning', Judge.missFor('sum'));
            await runSum(store, miss);
            if (sumRun.err) toast('error', '简介没写完：' + sumRun.err);
            else toast('success', `简介写好啦${sumRun.fails ? `（${sumRun.fails} 张没写上，再点一次就好）` : ''}`);
          }, { padding: '6px 14px' }),
          muted(`每次 ${size} 张 · 约 ${Math.ceil(miss.length / size)} 次请求`, { flex: '1', fontSize: '0.78em' }),
        ]));
      } else kids.push(bunSay(`${all.length} 张卡的简介，小兔都记下了`, { fontSize: '0.8em', opacity: '0.75' }));
      if (!sumRun.on && sumRun.err) kids.push(el('div', { textContent: '上次没写完：' + sumRun.err, style: { fontSize: '0.78em', color: 'var(--warning, #c0563f)', lineHeight: '1.5' } }));
      return el('div', { className: 'xfw-gsum', style: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '6px', borderTop: '1px dashed var(--SmartThemeBorderColor, #666)' } }, kids);
    };
    sumPaint = () => {
      if (box.isConnected) paint();
      else sumPaint = null;
    };
    const poolNow = () => {
      const now = Date.now();
      const p = all.filter(gachaMatch(store));
      return gacha.dust ? p.filter((c) => isDusty(c, now)) : p;
    };
    // 问问 AI：精准模式先让 AI 定标签（写进「想要 / 避开」），卡太少就从最后一组开始放宽，再从剩下的卡里挑
    // 小兔想的时候可能已经走开又回来了：想好了画现在开着的那一页
    const redraw = () => gacha.redraw?.();
    gacha.redraw = () => { if (box.isConnected) paint(); }; // 3.3.0 拆页时漏了这一句，灵感页点什么都不动
    const askAi = async (withTags) => {
      if (gacha.aiBusy) return;
      if (!Judge.configuredFor('pick')) return toast('warning', Judge.missFor('pick'));
      const ask = gacha.ask.trim();
      if (!ask) return toast('info', '先跟小兔说说想玩什么呀');
      gacha.aiBusy = withTags ? '小兔在想标签…' : '小兔在翻卡…';
      paint();
      try {
        if (withTags) {
          const f = await aiTags(store, ask);
          inPool('ask', () => {
            gacha.want = new Set(f.want.map((e) => 'i:' + e.it.n));
            for (const e of f.avoid) {
              gacha.avoid.add('i:' + e.it.n);
              gacha.want.delete('i:' + e.it.n);
            }
            const order = (k) => store.scheme.groups.indexOf(findEntry(store.scheme, k.slice(2))?.g);
            const loose = [];
            let use = poolNow();
            while (use.length < 3 && gacha.want.size) {
              const last = Math.max(...[...gacha.want].map(order));
              for (const k of [...gacha.want]) {
                if (order(k) === last) {
                  gacha.want.delete(k);
                  loose.push(k.slice(2));
                }
              }
              use = poolNow();
            }
            gacha.aiNote = { want: [...gacha.want].map((k) => k.slice(2)), avoid: f.avoid.map((e) => e.it.n), loose, n: use.length };
          });
          gacha.aiBusy = '小兔在翻卡…';
          redraw();
        }
        const use = inPool('ask', poolNow);
        if (!use.length) throw new Error('卡池空啦，少选几个标签试试？');
        if (!withTags && gacha.aiNote) gacha.aiNote = { ...gacha.aiNote, n: use.length, again: true };
        gacha.ai = await aiPick(store, use, ask);
        gacha.aiSel = 0;
      } catch (e) {
        toast('error', '小兔没挑出来：' + errText(e));
      }
      gacha.aiBusy = false;
      redraw();
    };
    const paint = () => {
      const y = box.scrollTop;
      box.innerHTML = '';
      const now = Date.now();
      const pool = poolNow();
      const P = gachaPools(pool, now);
      const up = todayUp(store, all); // 用全部卡来挑，一天里不会因为换卡池而变
      // 卡池：全部 / 吃灰池 + 想要 / 避开 两个标签面板
      const keyEntry = new Map(schemeEntries(store.scheme).map((e) => ['i:' + e.it.n, e]));
      for (const set of [gacha.want, gacha.avoid]) for (const k of [...set]) if (!keyEntry.has(k)) set.delete(k);
      const sm = { fontSize: '0.85em', padding: '4px 11px' };
      const flipIn = (set, other) => (k) => {
        if (set.has(k)) set.delete(k);
        else {
          set.add(k);
          other.delete(k);
        }
        paint();
      };
      const flipWant = flipIn(gacha.want, gacha.avoid);
      const flipAvoid = flipIn(gacha.avoid, gacha.want);
      const ai = kind !== 'draw';
      const museOn = kind === 'muse';
      if (museOn) {
        museView(box, card, store, redraw);
        box.scrollTop = y;
        return;
      }
      box.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        el('span', { textContent: '卡池：', style: { fontSize: '0.85em', opacity: '0.75' } }),
        chip('全部', !gacha.dust, () => { gacha.dust = false; paint(); }, sm),
        chip(`吃灰池（${DUST_DAYS} 天没聊）`, gacha.dust, () => { gacha.dust = true; paint(); }, sm),
      ]));
      box.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginTop: '-4px' } }, [
        chip(`想要${gacha.want.size ? ' · ' + gacha.want.size : ''} ${gacha.panel === 'want' ? '▴' : '▾'}`, gacha.panel === 'want' || gacha.want.size > 0, () => { gacha.panel = gacha.panel === 'want' ? null : 'want'; paint(); }, sm),
        ...[...gacha.want].map((k) => sChip(`${k.slice(2)} ×`, true, keyEntry.get(k)?.g.color, () => flipWant(k), { padding: '4px 9px' })),
        chip(`避开${gacha.avoid.size ? ' · ' + gacha.avoid.size : ''} ${gacha.panel === 'avoid' ? '▴' : '▾'}`, gacha.panel === 'avoid', () => { gacha.panel = gacha.panel === 'avoid' ? null : 'avoid'; paint(); }, { ...sm, borderStyle: 'dashed' }),
        ...[...gacha.avoid].map((k) => chip(`🚫 ${k.slice(2)} ×`, false, () => flipAvoid(k), { ...sm, padding: '4px 9px', textDecoration: 'line-through', borderStyle: 'dashed' })),
      ]));
      if (gacha.panel) {
        const isAvoid = gacha.panel === 'avoid';
        const set = isAvoid ? gacha.avoid : gacha.want;
        const flip = isAvoid ? flipAvoid : flipWant;
        const parts = [];
        for (const g of store.scheme.groups) {
          const cnt = (it) => all.filter((c) => hasItem(c.avatar, it)).length;
          const wc = (it, bold) => {
            const n = cnt(it);
            const k = 'i:' + it.n;
            if (!n && !set.has(k)) return null;
            return isAvoid
              ? chip(`${set.has(k) ? '🚫 ' : ''}${it.n} ${n}`, set.has(k), () => flip(k), { ...sm, ...(bold ? { fontWeight: 'bold' } : {}), borderColor: g.color })
              : sChip(`${it.n} ${n}`, set.has(k), g.color, () => flip(k), bold ? { fontWeight: 'bold' } : {});
          };
          const lines = [];
          if (g.nest) {
            for (const it of g.items) {
              const head = wc(it, true);
              if (head) lines.push(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [head, el('span', { textContent: '›', style: { opacity: '0.35' } }), ...(it.kids || []).map((k) => wc(k)).filter(Boolean)]));
            }
          } else {
            const ws = g.items.map((it) => wc(it)).filter(Boolean);
            if (ws.length) lines.push(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, ws));
          }
          if (!lines.length) continue;
          const key = gacha.panel + ':' + g.id;
          const picked = [...set].filter((k) => keyEntry.get(k)?.g === g).map((k) => colorTag(k.slice(2), isAvoid ? null : g.color, true));
          parts.push(el('div', { className: 'pm-taggroup' }, [
            foldHead(key, g, picked, paint, gacha.open, '没选'),
            gacha.open.has(key) ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '2px 0 4px 15px' } }, lines) : null,
          ]));
        }
        box.append(el('div', { className: 'pm-filterpanel', style: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '10px', borderRadius: '12px', border: '1px dashed var(--SmartThemeBorderColor, #666)' } }, [
          isAvoid ? bunSay('沾上这些的卡，小兔都帮你挡掉', { fontSize: '0.78em', opacity: '0.75' }) : el('div', { textContent: '同一组里有一个就行，不同组的都要有', style: { fontSize: '0.78em', opacity: '0.6' } }),
          ...parts,
        ]));
      }
      box.append(muted(`卡池 ${pool.length} 张 · 吃灰 ${P.SR.length} 张 · 从没聊过 ${pool.filter((c) => !c.last).length} 张`));
      if (up && !ai) box.append(el('div', { style: { fontSize: '0.85em' } }, ['🎐 今日 UP：', colorTag(up.it.n, up.g.color, true), el('span', { textContent: '  概率 ×3', style: { opacity: '0.6', fontSize: '0.9em', whiteSpace: 'pre' } })]));
      // 抽
      const go = (n) => {
        if (!pool.length) return toast('warning', '卡池空啦，少选几个标签试试？');
        gacha.last = { list: drawCards(store, pool, n, up), at: Date.now(), n, fresh: true };
        gacha.pick = n === 1 ? 0 : -1;
        paint();
        reveal();
      };
      if (!ai) box.append(el('div', { style: { display: 'flex', gap: '8px' } }, [
        btn('✦ 抽一次', () => go(1), { flex: '1', textAlign: 'center', fontWeight: 'bold', padding: '10px' }),
        btn('✦✦ 十连', () => go(10), { flex: '1', textAlign: 'center', fontWeight: 'bold', padding: '10px' }),
      ]));
      if (!ai) {
        box.append(el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, [
          bunSay(`十连必出 SR · 再抽 ${Math.max(1, PITY_SSR - gs.pity)} 次必出 SSR`, { flex: '1', fontSize: '0.8em', opacity: '0.8' }),
          linkText(gacha.rates ? '收起' : '概率 ›', () => { gacha.rates = !gacha.rates; paint(); }),
        ]));
        if (gacha.rates) box.append(muted('R 70%：卡池里随便一张 · SR 25%：吃灰的卡 · SSR 5%：吃灰最久或从没聊过的。刚聊过的、你说过一般般、不好玩，或者只打了 1～2 星的少出现，过阵子会慢慢回来。', { fontSize: '0.75em', lineHeight: '1.5' }));
      }
      // 问问 AI
      if (ai) {
        const askBox = el('textarea', { className: 'text_pole', rows: 2, placeholder: '跟小兔说说今天想玩什么～比如：虐一点的古风，男主是师尊', value: gacha.ask, style: { width: '100%', boxSizing: 'border-box', margin: '0', resize: 'vertical' } });
        askBox.addEventListener('input', () => { gacha.ask = askBox.value; });
        box.append(el('div', { className: 'xfw-gask', style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px', borderRadius: '12px', border: '1px dashed var(--SmartThemeQuoteColor, #c8885a)' } }, [
          askBox,
          el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
            chip('先筛标签再挑', store.ai.pick !== 'one', () => { store.ai.pick = 'two'; saveStore(store); paint(); }, { fontSize: '0.8em', padding: '3px 10px' }),
            chip('直接挑', store.ai.pick === 'one', () => { store.ai.pick = 'one'; saveStore(store); paint(); }, { fontSize: '0.8em', padding: '3px 10px' }),
          ]),
          el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
            btn(gacha.aiBusy || '✨ 帮我挑', () => askAi(store.ai.pick !== 'one'), { padding: '6px 14px', fontWeight: 'bold' }),
            muted(store.ai.pick !== 'one' ? '先按标签筛一遍，再细细挑 · 2 次请求' : `直接从 ${pool.length} 张里挑 · 1 次请求`, { flex: '1', fontSize: '0.78em', lineHeight: '1.45' }),
          ]),
          sumLine(),
        ]));
      }
      // AI 挑的
      if (ai) {
        if (!gacha.ai) {
          box.scrollTop = y;
          return;
        }
        const stage = el('div', { className: 'xfw-gacha', style: { display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '4px' } });
        const N = gacha.aiNote;
        if (N) {
          stage.append(el('div', { className: 'xfw-gnote', style: { fontSize: '0.82em', lineHeight: '1.6', padding: '8px 10px', borderRadius: '10px', background: 'rgba(127,127,127,0.08)' } }, [
            bunSay(`小兔猜你：${N.want.length ? '想要 ' + N.want.join('、') : '没什么特别想要的'}${N.avoid.length ? ' · 避开 ' + N.avoid.join('、') : ''}`, { fontSize: '1em' }),
            N.loose.length ? el('div', { textContent: `「${N.loose.join('、')}」的卡太少，小兔先放宽了`, style: { opacity: '0.75' } }) : null,
            el('div', { textContent: `${N.again ? '按你改过的标签' : '筛到'} ${N.n} 张${N.n <= PICK_RICH_MAX ? '，每张都细细看过' : ''}。不对的话改改上面的标签，再挑一次～`, style: { opacity: '0.75' } }),
          ].filter(Boolean)));
        }
        stage.append(el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
          bunSay(`小兔挑出了 ${gacha.ai.length} 张，也许有你想要的`, { fontSize: '0.9em', fontWeight: 'bold', flex: '1' }),
          btn('🔁 再挑一次', () => askAi(false), { padding: '4px 10px', fontSize: '0.8em' }),
        ]));
        gacha.ai.forEach((p, i) => {
          const sel = gacha.aiSel === i;
          stage.append(el('div', {
            onclick: () => { gacha.aiSel = i; paint(); },
            style: { display: 'flex', gap: '10px', alignItems: 'center', padding: '8px', borderRadius: '10px', cursor: 'pointer',
              border: `1px solid ${sel ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'var(--SmartThemeBorderColor, #555)'}` },
          }, [
            img(thumbUrl('avatar', p.c.avatar), '44px'),
            el('div', { style: { flex: '1', minWidth: '0' } }, [
              el('b', { textContent: `${i + 1}. ${p.c.name}` }),
              el('div', { textContent: p.why, style: { fontSize: '0.82em', opacity: '0.8', lineHeight: '1.5' } }),
            ]),
          ]));
          if (sel) stage.append(gachaInfo(card, store, { av: p.c.avatar, tier: 'R', last: p.c.last }, null));
        });
        box.append(stage);
        box.scrollTop = y;
        return;
      }
      // 抽到的
      const L = gacha.last;
      // 抽卡页最下面：没灵感的话，拿抽到的（或者当前的）卡去问小兔
      const museLink = () => el('div', { className: 'xfw-gmuse', style: { textAlign: 'center', fontSize: '0.8em', padding: '6px 0 2px' } }, [linkText('没什么灵感？让小兔和你一起想 ›', () => {
        const r = L ? (L.n === 1 ? L.list[0] : L.list[gacha.pick]) : null;
        muse.av = r?.av || currentCardAvatar() || '';
        muse.from = r?.av ? 'draw' : 'cur';
        muse.err = null;
        muse.essay = new Set();
        gacha.mode = 'ai';
        gacha.sub = 'muse';
        gacha.from = 'draw';
        showGacha(card);
      })]);
      if (!L) {
        box.append(museLink());
        box.scrollTop = y;
        return;
      }
      const stage = el('div', { className: 'xfw-gacha', style: { display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center', paddingTop: '6px' } });
      box.append(stage);
      if (L.n === 1) {
        const r = L.list[0];
        stage.append(flipCard(r, 'big'));
        const info = gachaInfo(card, store, r, () => go(1));
        info.classList.add('xfw-ginfo');
        if (L.fresh) info.style.opacity = '0'; // 翻过来以后再出现，不提前剧透
        stage.append(info);
      } else {
        const best = L.list.some((r) => r.tier === 'SSR') ? 'SSR' : L.list.some((r) => r.tier === 'SR') ? 'SR' : 'R';
        stage.append(el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '6px', width: '100%' } },
          L.list.map((r, i) => {
            const f = flipCard(r, 'small', () => {
              gacha.pick = i;
              L.fresh = false;
              paint();
            });
            if (gacha.pick === i) f.style.outline = `2px solid ${TIER_COLOR[r.tier]}`;
            return f;
          })));
        stage.append(gacha.pick < 0 ? bunSay(`这次最好的是 ${best}，点一张看看～`, { textAlign: 'center', opacity: '0.8' }) : muted('点别的卡换着看', { textAlign: 'center' }));
        if (gacha.pick >= 0) stage.append(gachaInfo(card, store, L.list[gacha.pick], () => go(10)));
        else stage.append(btn('再来十连', () => go(10), { padding: '8px 16px' }));
      }
      box.append(museLink());
      // 已经翻开的直接显示正面；刚抽的由 reveal() 一张张翻
      if (!L.fresh) stage.querySelectorAll('.xfw-gflip').forEach((f) => f.classList.add('on'));
      box.scrollTop = y;
    };
    // 刚抽完：一张张翻过来，最后按最好的档位响一声
    const reveal = () => {
      const L = gacha.last;
      if (!L) return;
      const flips = [...box.querySelectorAll('.xfw-gacha .xfw-gflip')];
      flips[0]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      flips.forEach((f, i) => setTimeout(() => f.classList.add('on'), 250 + i * 140));
      const best = L.list.some((r) => r.tier === 'SSR') ? 4 : L.list.some((r) => r.tier === 'SR') ? 3 : 1;
      setTimeout(() => {
        L.fresh = false;
        const info = box.querySelector('.xfw-ginfo');
        if (info) {
          info.style.transition = 'opacity .4s';
          info.style.opacity = '1';
        }
        try {
          Sfx.play(best);
        } catch (e) { /* 没声音也没关系 */ }
      }, 250 + flips.length * 140 + 300);
    };
    paint();
  }

  // 找酒馆里已经重复的卡：同名的放在一起，比一比内容
  async function showDupes(card, back = null) {
    card.innerHTML = '';
    header(card, '找重复的卡', () => (back ? back() : showHome(card)));
    const box = scrollBox();
    box.style.gap = '10px';
    card.append(box);
    const wait = bunSay('小兔在比对同名的卡…', { opacity: '0.7' });
    box.append(wait);
    const groups = new Map();
    for (const c of chars()) {
      if (!c?.avatar) continue;
      const k = normName(c.name);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c.avatar);
    }
    const found = [];
    for (const avs of groups.values()) {
      if (avs.length < 2) continue;
      const sigs = new Map();
      for (const av of avs) {
        const sg = await fullSig(av);
        if (!sigs.has(sg)) sigs.set(sg, []);
        sigs.get(sg).push(av);
      }
      found.push({ avs, sigs });
    }
    if (!card.isConnected) return;
    wait.remove();
    if (!found.length) {
      box.append(asEmpty(bunSay('没有同名的卡，干干净净～', { padding: '8px 2px', opacity: '0.75' })));
      return;
    }
    const same = found.filter((g) => [...g.sigs.values()].some((x) => x.length > 1));
    box.append(bunSay(`小兔找到 ${found.length} 组同名的卡，${same.length} 组里有一模一样的。点进档案就能删掉多的那张。`, { opacity: '0.85' }));
    found.sort((a, b) => Number([...b.sigs.values()].some((x) => x.length > 1)) - Number([...a.sigs.values()].some((x) => x.length > 1)));
    for (const g of found) {
      const name = chars()[charIndex(g.avs[0])]?.name || '';
      box.append(sectionTitle(`🎴 ${name}（${g.avs.length} 张）`));
      for (const [, avs] of g.sigs) {
        for (const av of avs) {
          const c = chars()[charIndex(av)];
          if (!c) continue;
          box.append(el('div', {
            className: 'pm-row', onclick: () => showProfile(card, av, () => showDupes(card, back)),
            style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 2px', cursor: 'pointer', borderBottom: '1px solid var(--SmartThemeBorderColor, #444)' },
          }, [
            img(thumbUrl('avatar', av), '42px'),
            el('div', { style: { flex: '1', minWidth: '0' } }, [
              el('b', { textContent: c.name, style: { display: 'block' } }),
              muted([avs.length > 1 ? `和另外 ${avs.length - 1} 张一模一样` : '内容和其他同名的不一样', addedAt(c) ? addedText(addedAt(c)) : '', Number(c.date_last_chat) ? `上次聊天 ${ago(Number(c.date_last_chat))}` : '还没聊过'].filter(Boolean).join(' · ')),
            ]),
            avs.length > 1 ? badge('重复') : null,
          ]));
        }
      }
    }
  }

  // ==========================================================
  //  卡片档案
  // ==========================================================
  let quadOpen = { av: '', k: '', swap: false, look: '' }; // 档案页田字格展开着哪一格（去别的页再回来还开着）
  async function showProfile(card, avatar, back) {
    card.innerHTML = '';
    const goBack = back || (() => showHome(card));
    header(card, '卡片档案', goBack);
    const box = scrollBox();
    box.style.gap = '12px';
    card.append(box);
    box.append(bunSay('小兔在找…', { opacity: '0.6' }));
    let idx = charIndex(avatar);
    if (idx < 0) {
      box.innerHTML = '';
      box.append(muted('找不到这张卡，可能已经被删掉了'));
      return;
    }
    try {
      await ctx().unshallowCharacter?.(idx); // 列表里只有简要信息，看档案时把完整内容读出来
    } catch (e) { /* 读不到完整内容就只显示已有的 */ }
    idx = charIndex(avatar);
    const c = chars()[idx];
    const store = loadStore();
    const name = String(c.name || '');
    const reload = () => showProfile(card, avatar, back);
    // 从这页跳去别的页签后，「返回」回到这张卡的档案（重新读一遍，那边改过的也能看到）
    const comeBack = () => { selectTab('cards'); Hub.mounted.cards = true; return reload(); };
    box.innerHTML = '';

    // 封面 + 名字 + 几行小字
    const setAvatar = async (file) => {
      try {
        await changeCardAvatar(avatar, file);
        toast('success', '头像换好啦');
      } catch (e) {
        toast('error', '换头像失败：' + errText(e));
      }
      reload();
    };
    // 酒馆助手版本较旧时：打开这张卡的编辑页，点头像就能换
    const doAvatar = () => openCard(avatar).then(() => ctx().selectCharacterById(charIndex(avatar), { switchMenu: true }))
      .then(() => toast('info', '已打开这张卡的编辑页，点头像就能换'))
      .catch((e) => toast('error', errText(e)));
    const favOn = isFav(c);
    const flipFav = async () => {
      try {
        await setFav(avatar, !favOn);
        toast('success', favOn ? '不追了' : '在追啦（就是酒馆的收藏）');
      } catch (e) {
        toast('error', errText(e));
      }
      reload();
    };
    const facts2 = [
      `上次聊天 ${ago(Number(c.date_last_chat) || 0)}`,
      addedAt(c) ? addedText(addedAt(c)) : '',
      c.data?.creator ? '作者 ' + c.data.creator : '',
      groupOf(store, avatar) ? `${groupOf(store, avatar).name} · ${groupOf(store, avatar).members.length} 个版本` : '',
    ].filter(Boolean);
    const isCur = currentCardAvatar() === avatar;
    const tagLine = el('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '3px' } });
    box.append(el('div', { className: 'xfw-hero' }, [
      Covers.node(avatar, name, thumbUrl('avatar', avatar), { width: '106px', alignSelf: 'flex-start' }),
      el('div', { className: 'xfw-herotext' }, [
        el('div', { className: 'xfw-heroname', textContent: name }),
        ...facts2.map((t) => el('div', { className: 'xfw-quiet', textContent: t })),
        tagLine,
      ]),
    ]));
    // 标签：平时只在名字下面显示贴着的，点「贴标签」展开四组来点
    const tagBox = el('div', { style: { display: 'none', flexDirection: 'column', gap: '8px', padding: '12px', borderRadius: '12px', background: 'var(--xfw-soft, transparent)', border: '1px solid var(--SmartThemeBorderColor, #ccc)' } });
    let tagOpen = false;
    const act = (icon, label, fn, on, fill2) => {
      const a = el('div', { className: 'xfw-act' + (on ? ' on' : ''), onclick: fn }, [ico(icon, fill2), el('span', { textContent: label })]);
      a.setAttribute('role', 'button');
      return a;
    };
    const tagAct = act('tag', '贴标签', () => { tagOpen = !tagOpen; paintTags(); });
    const paintTags = () => {
      tagLine.innerHTML = '';
      const on = shownTagsOf(store, avatar);
      const old = oldTagsOf(store, avatar);
      tagLine.append(...on.map((e) => colorTag(e.it.n, e.g.color, true)), ...(on.length ? [] : old.map((id) => colorTag(tagById(id)?.name || '?', null, true))));
      if (!on.length && !old.length) tagLine.append(el('span', { className: 'xfw-quiet', textContent: '还没贴标签' }));
      tagAct.classList.toggle('on', tagOpen);
      tagBox.style.display = tagOpen ? 'flex' : 'none';
      tagBox.innerHTML = '';
      if (!tagOpen) return;
      const t = chip('小兔来分类', false, () => {
        aiTarget = [avatar];
        aiRange = 'one';
        sorterFrom(card, 'ai', () => showProfile(card, avatar, back));
      });
      t.prepend(bunIcon());
      tagBox.append(tagPicker(store, avatar, paintTags), el('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, [t]));
    };
    paintTags();
    box.append(
      el('div', { className: 'xfw-main', textContent: isCur ? '正在聊 · 回到聊天' : '打开聊天', style: { flex: 'none' }, onclick: () => (isCur ? closePanel() : openCard(avatar).catch((e) => toast('error', errText(e)))) }),
      el('div', { className: 'xfw-acts', style: { gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', marginTop: '-4px' } }, [
        act('star', favOn ? '在追' : '追', flipFav, favOn, favOn),
        tagAct,
        hasTH('updateCharacterWith') ? coverFile(act('photo', '换头像', null), { accept: 'image/*', label: '换头像', onFiles: setAvatar }) : act('photo', '换头像', doAvatar),
        act('pen', '重命名', () => runCharMenu(avatar, 'renameCharButton').catch((e) => toast('error', errText(e)))),
        act('swap', '更新替换', () => runCharMenu(avatar, 'replace_update').catch((e) => toast('error', errText(e)))),
      ]),
      tagBox,
    );
    // 田字格：这张卡身上挂着什么。点一格，下面展开来换
    const quad = el('div', { className: 'xfw-quad' });
    const panel = el('div', { className: 'xfw-quadpanel', style: { display: 'none' } });
    if (quadOpen.av !== avatar) quadOpen = { av: avatar, k: '', swap: false, look: '' };
    let wb = null;
    let books = [];
    let ps = personasOfCard(avatar);
    let nowPersona = ''; // 正在用的人设
    const some = (list, unit) => (list.length > 1 ? `${list[0]} 等 ${list.length} ${unit}` : list[0] || '');
    const paintQuad = () => {
      const pick = (k) => () => { Object.assign(quadOpen, { k: quadOpen.k === k ? '' : k, swap: false, look: '' }); paintQuad(); };
      const wait = wb === null ? '小兔在看…' : wb ? '没有' : '读不到';
      const cells = [
        ['main', quadCell('book', '主世界书', wb?.primary || '', wait, pick('main'))],
        ['more', quadCell('books', '附加世界书', some(wb?.additional || [], '本'), wait, pick('more'))],
        ['preset', quadCell('slide', '绑定预设', Bind.get(avatar)?.preset || '', '跟着平时的', pick('preset'))],
        ['user', quadCell('user', '本卡的人设', some(ps.map((p) => p.title || p.name), '个'), '还没挂', pick('user'))],
      ];
      for (const [k, c2] of cells) c2.classList.toggle('on', quadOpen.k === k);
      quad.replaceChildren(...cells.map(([, c2]) => c2));
      paintPanel();
    };
    const bind = async (next, msg) => {
      try {
        await bindCardBooks(avatar, next);
        wb = next;
        quadOpen.swap = false;
        toast('success', msg);
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
      paintQuad();
    };
    const bookPicker = (skip, onPick, hint) => bookPickList(books, skip, onPick, hint);
    function paintPanel() {
      const cell = quadOpen.k;
      panel.style.display = cell ? '' : 'none';
      panel.innerHTML = '';
      if (!cell) return;
      if (cell === 'user') {
        const label = (p) => (p.title ? `${p.name} · ${p.title}` : p.name);
        const now = nowPersona;
        const link = (p, on) => {
          try {
            Personas.linkCard(p.avatar, { avatar, name: String(c.name || '') }, on);
            toast('success', on ? `挂上啦：${label(p)}` : `已拿掉：${label(p)}`);
          } catch (e) {
            toast('error', '保存失败：' + errText(e));
          }
          ps = personasOfCard(avatar);
          paintQuad();
        };
        const face = (p) => Object.assign(img(thumbUrl('persona', p.avatar), '34px'), { style: 'width:34px;height:44px;object-fit:cover;border-radius:6px;flex-shrink:0' });
        for (const p of ps) panel.append(el('div', { className: 'xfw-line pm-row', onclick: () => jumpPersona(p.avatar, comeBack), style: { padding: '7px 0' } }, [
          face(p),
          el('span', { className: 'xfw-linev', textContent: label(p) + (p.avatar === now ? '（正在用）' : ''), style: { fontWeight: '600' } }),
          el('span', { className: 'xfw-linego', textContent: '拿掉', onclick: (ev) => { ev.stopPropagation(); link(p, false); } }),
          el('span', { className: 'xfw-liner', textContent: '›' }),
        ]));
        // 没挂的：正在用的那个排最前面，点一下就挂；其余的打字找
        const rest = (Personas.personaList?.() || []).filter((p) => !ps.some((x) => x.avatar === p.avatar)).map((p) => ({ avatar: p.avatar, name: p.name, title: p.title === p.name ? '' : p.title || '' }));
        const cur = rest.find((p) => p.avatar === now);
        const addRow = (p, small) => el('div', { className: 'xfw-line pm-row', onclick: () => link(p, true), style: { padding: '7px 0' } }, [
          face(p),
          el('span', { className: 'xfw-linev' }, [el('span', { textContent: label(p) }), small ? el('small', { textContent: small, style: { display: 'block', opacity: '0.6', fontSize: '0.8em' } }) : null].filter(Boolean)),
          el('span', { className: 'xfw-liner', textContent: small ? '挂上 ＋' : '＋' }),
        ]);
        if (cur) {
          const row = addRow(cur, '正在用的人设');
          row.classList.add('xfw-nowpersona');
          panel.append(row);
        }
        const others = rest.filter((p) => p !== cur);
        if (others.length) {
          const q = el('input', { className: 'text_pole', type: 'search', placeholder: '挂别的人设…' });
          const list = el('div', { className: 'xfw-picklist' });
          const fillList = () => {
            const ws = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
            const hit = others.filter((p) => ws.every((w) => label(p).toLowerCase().includes(w)));
            list.replaceChildren(...(hit.length ? hit.map((p) => addRow(p)) : [muted('没有这个人设', { padding: '8px 0' })]));
          };
          q.addEventListener('input', fillList);
          fillList();
          panel.append(q, list);
        }
        if (!panel.childElementCount) panel.append(muted('还没有人设，先去「整理 → 人设」建一个吧。', { padding: '9px 0 0' }));
        return;
      }
      if (cell === 'preset') {
        Bind.panel(panel, avatar, paintQuad, () => jumpTo('presets', async (p, b) => {
          Hub.backs.presets = b;
          await Presets.mount(p);
        }, comeBack));
        return;
      }
      if (!wb) return panel.append(muted(wb === null ? '小兔还在看…' : '读不到这张卡的世界书，看看酒馆助手开着没有。', { padding: '9px 0 0' }));
      const add = wb.additional || [];
      const swap = (on) => { quadOpen.swap = on; paintQuad(); };
      if (cell === 'main') {
        const others = (hint) => bookPicker([wb.primary], (n) => bind({ primary: n, additional: add.filter((x) => x !== n) }, `主世界书：${n}`), hint);
        if (!wb.primary) panel.append(...others('找一本绑上…'));
        else panel.append(...Books.bookPeek(wb.primary, {
          swapping: quadOpen.swap, onSwap: swap, back: comeBack, picker: () => others('换成别的…'),
          off: () => bind({ primary: null, additional: add }, '已解绑主世界书'),
        }));
        return;
      }
      // 附加的可以有好几本：点书名展开那本的条目，只有一本就直接展开
      const look = add.length === 1 && quadOpen.look === '' ? add[0] : quadOpen.look;
      for (const n of add) {
        const open = n === look;
        panel.append(el('div', { className: 'xfw-peekhead' + (open ? ' on' : '') }, [
          el('div', { className: 'xfw-peekname', onclick: () => { quadOpen.look = open ? '-' : n; paintQuad(); } }, [el('span', { textContent: n }), ico('down')]),
          el('span', { className: 'xfw-linego', textContent: '拿掉', onclick: () => bind({ primary: wb.primary || null, additional: add.filter((x) => x !== n) }, `已拿掉：${n}`) }),
        ]), ...(open ? [Books.entryPeek(n, comeBack)] : []));
      }
      if (add.length && !quadOpen.swap) panel.append(el('div', { className: 'xfw-line', onclick: () => swap(true) }, [el('span', { className: 'xfw-linev', textContent: '再加一本' }), el('span', { className: 'xfw-liner', textContent: '＋' })]));
      else panel.append(...bookPicker([wb.primary, ...add], (n) => bind({ primary: wb.primary || null, additional: [...add, n] }, `已加上附加世界书：${n}`), add.length ? '再加一本…' : '找一本加上…'));
    }
    box.append(el('div', {}, [quad, panel]));
    paintQuad();
    Promise.resolve(Personas.currentAvatar?.()).then((a) => {
      nowPersona = a || '';
      if (nowPersona && quad.isConnected && quadOpen.k === 'user') paintQuad();
    }, () => {});
    (async () => {
      try {
        wb = (await readCardBooks(avatar)) || false;
        if (wb) wb = { primary: wb.primary || null, additional: [...(wb.additional || [])] };
        books = (await worldNames()).sort((a, b) => a.localeCompare(b, 'zh'));
      } catch (e) {
        wb = wb || false;
      }
      if (quad.isConnected) paintQuad();
    })();

    // 开场白：主开场白 + 所有备用开场白，点数字换一条
    const greets = [c.first_mes || c.data?.first_mes, ...(c.data?.alternate_greetings || c.alternate_greetings || [])].filter((s) => s && String(s).trim());
    const plainFold = (key, title, text) => (String(text || '').trim() ? foldRow(key, title, '', (b) => { b.textContent = fill(text, name).trim(); }) : null);
    const greetFold = greets.length ? foldRow('greet', '开场白', `${greets.length} 条`, (b) => {
      let gi = 0;
      let full = false;
      const nums = el('div', { className: 'xfw-nums' });
      const text = el('div');
      const toggle = el('span', { style: { display: 'inline-block', padding: '8px 0 0', fontSize: '0.9em', color: 'var(--SmartThemeQuoteColor, #c8885a)', cursor: 'pointer' }, onclick: () => { full = !full; paint(); } });
      const paint = () => {
        nums.replaceChildren(...greets.map((_, k) => el('span', { className: k === gi ? 'on' : '', textContent: k ? String(k + 1) : '主', onclick: () => { gi = k; full = false; paint(); } })));
        const t = fill(greets[gi], name).trim();
        text.textContent = full || t.length <= 260 ? t : t.slice(0, 260) + '……';
        toggle.textContent = t.length <= 260 ? '' : full ? '收起' : '展开全文';
        toggle.style.display = t.length <= 260 ? 'none' : 'inline-block';
      };
      if (greets.length > 1) b.append(nums);
      b.append(text, toggle);
      paint();
    }) : null;
    const S0 = sums(store)[avatar];
    const T0 = teases(store)[avatar]?.t;
    const folds1 = [greetFold, S0 || T0 ? foldRow('sum', '小兔写的简介', '', (b) => { b.textContent = [S0, T0].filter(Boolean).map((t) => fill(t, name)).join('\n\n'); }) : null].filter(Boolean);
    if (folds1.length) box.append(el('div', { className: 'xfw-folds' }, folds1));

    box.append(savesSection(card, avatar));
    box.append(reviewSection(card, avatar));

    const folds2 = [plainFold('notes', '作者备注', c.data?.creator_notes || c.creatorcomment), plainFold('desc', '角色设定', c.description || c.data?.description)].filter(Boolean);
    if (folds2.length) box.append(el('div', { className: 'xfw-folds' }, folds2));

    // 删除
    box.append(el('div', {
      className: 'xfw-dangerline', textContent: '删除这张卡',
      onclick: async () => {
        try {
          const r = await deleteCard(avatar);
          if (!r) return;
          toast('success', `已删除：${r.name}${r.book ? `，世界书「${r.book}」也删了` : ''}${r.kept ? `（世界书「${r.kept}」还有别处在用，留着）` : ''}`);
          if (r.failed) toast('warning', `世界书「${r.failed}」没删掉，可以到世界书页里删`);
          if (Hub.active === 'cards') showHome(card);
        } catch (e) {
          toast('error', '删除失败：' + errText(e));
        }
      },
    }));
  }

  // 一本世界书还有谁在用（删卡时决定要不要连世界书一起删）
  function bookUsers(name, exceptAvatar, wi, globals = []) {
    const out = [];
    const others = chars().filter((x) => x && x.avatar !== exceptAvatar && cardWorld(x) === name);
    if (others.length) out.push(others.length > 2 ? `「${others[0].name}」等 ${others.length} 张卡` : others.map((x) => `「${x.name}」`).join('、'));
    const lore = (wi?.world_info?.charLore || []).filter((e) => e.name !== charaFile(exceptAvatar) && (e.extraBooks || []).includes(name));
    if (lore.length) out.push(`${lore.length} 张卡的附加世界书`);
    if ([...(wi?.selected_world_info || []), ...globals].includes(name)) out.push('全局世界书');
    const pu = ctx().powerUserSettings || {};
    if (Object.values(pu.persona_descriptions || {}).some((d) => d?.lorebook === name)) out.push('人设世界书');
    if (ctx().chatMetadata?.world_info === name && currentCardAvatar() !== exceptAvatar) out.push('当前聊天');
    return out;
  }

  // 删卡：和酒馆一样连聊天记录一起删；主世界书没有别处在用的话也一起删
  async function deleteCard(avatar) {
    let idx = charIndex(avatar);
    if (idx < 0) throw new Error('找不到这张卡');
    try {
      await ctx().unshallowCharacter?.(idx);
    } catch (e) { /* 用简要信息 */ }
    idx = charIndex(avatar);
    const c = chars()[idx];
    const name = String(c.name || '');
    const wi = await stModule('scripts/world-info.js').catch(() => null);
    const primary = String(c.data?.extensions?.world || '');
    // 世界书列表先问酒馆助手（TT 上读不到酒馆内部模块时也认得出来）
    const books = await worldNames();
    const hasBook = !!primary && (books.includes(primary) || (Array.isArray(wi?.world_names) && wi.world_names.includes(primary)));
    let globals = [];
    try {
      if (hasTH('getGlobalWorldbookNames')) globals = (await TH.getGlobalWorldbookNames()) || [];
    } catch (e) { /* 读不到就只看酒馆自己的 */ }
    const users = hasBook ? bookUsers(primary, avatar, wi, globals) : [];
    const lines = [`角色卡「${escHtml(name)}」和它的<b>所有聊天记录</b>都会删掉。`];
    if (hasBook && !users.length) lines.push(`它的主世界书「${escHtml(primary)}」也会一起删掉。`);
    if (hasBook && users.length) lines.push(`主世界书「${escHtml(primary)}」还在被${escHtml(users.join('、'))}用，会留着。`);
    lines.push('<b>删了就找不回来了。</b>');
    if (!(await askConfirm(`删除角色卡：${name}`, lines))) return null;

    if (currentCardAvatar() === avatar) {
      // 正在聊的卡：交给酒馆自己删（它会先关掉聊天）
      const s = await stModule('script.js');
      if (typeof s?.deleteCharacter !== 'function') throw new Error('这个酒馆版本删不了当前的卡，请在角色卡页删');
      if (!(await s.deleteCharacter(avatar, { deleteChats: true }))) throw new Error('酒馆没有删掉这张卡');
    } else {
      // 别的卡：不打断现在的聊天
      let past = [];
      try {
        const r = await P.fetch(stUrl('api/characters/chats'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ avatar_url: avatar }) });
        if (r.ok) past = Object.values(await r.json()).filter((x) => x && x.file_name);
      } catch (e) { /* 只影响通知别的扩展 */ }
      const res = await P.fetch(stUrl('api/characters/delete'), {
        method: 'POST', headers: reqHeaders(), cache: 'no-cache', body: JSON.stringify({ avatar_url: avatar, delete_chats: true }),
      });
      if (!res.ok) throw new Error('酒馆返回 ' + res.status);
      const tm = tagMap();
      if (tm) delete tm[avatar];
      const es = ctx().eventSource;
      const et = ctx().eventTypes || {};
      try {
        for (const ch of past) await es?.emit?.(et.CHAT_DELETED || 'chat_deleted', String(ch.file_name).replace('.jsonl', ''));
        await es?.emit?.(et.CHARACTER_DELETED || 'characterDeleted', { id: idx, character: c });
      } catch (e) { /* 别的扩展的事 */ }
      const s = await stModule('script.js');
      if (typeof s?.getCharacters === 'function') await s.getCharacters();
      else if (typeof ctx().getCharacters === 'function') await ctx().getCharacters();
    }

    // 收尾：附加世界书的记录、版本夹、人设挂卡、绑定的预设
    Bind.drop(avatar);
    try {
      if (typeof wi?.charSetAuxWorlds === 'function') wi.charSetAuxWorlds(charaFile(avatar), []);
    } catch (e) { /* 不影响 */ }
    const store = loadStore();
    for (const g of store.groups) g.members = g.members.filter((a) => a !== avatar);
    store.groups = store.groups.filter((g) => g.members.length > 1);
    saveStore(store);
    const ps = ctx().extensionSettings?.persona_manager_xf;
    if (ps?.personas) {
      for (const info of Object.values(ps.personas)) info.cards = (info.cards || []).filter((r) => r.avatar !== avatar);
    }
    ctx().saveSettingsDebounced?.();

    let book = null;
    let failed = null;
    if (hasBook && !users.length) {
      try {
        if (await deleteBook(primary)) book = primary;
        else failed = primary;
      } catch (e) {
        console.warn('[工作台] 世界书没删掉', e);
        failed = primary;
      }
    }
    return { name, book, failed, kept: hasBook && users.length ? primary : null };
  }

  // ==========================================================
  //  整理：一张张分 / 小兔分类 / 标签方案 / 版本归组 / 写简介和悬念，各是一页；「整理角色卡」是它们的目录
  // ==========================================================
  let sorterHome = null; // 从哪儿进来的：返回时回那边（没有就回挑卡）
  let sorterShown = null; // 上一次画的整理页：同一页重画时接着停在原来滚到的地方
  const SORT_NAME = { one: '一张张分', ai: '小兔分类', zone: '标签方案', ver: '版本归组', write: '写简介和悬念' };
  // 从 back 那儿走进整理的某一页：返回时回 back，再返回还是原来的地方
  function sorterFrom(card, tab, back) {
    const was = sorterHome;
    sorterHome = () => {
      sorterHome = was;
      back();
    };
    showSorter(card, tab);
  }
  // 目录：五件事各进各的页
  function showSortMenu(card, back) {
    card.innerHTML = '';
    sorterHome = back;
    header(card, '整理角色卡', () => (back ? back() : showHome(card)));
    const store = loadStore();
    const box = scrollBox();
    card.append(box);
    const todo = todoOf(store);
    const wait = Object.keys(store.ai?.sug || {}).filter((av) => charIndex(av) >= 0).length;
    const go = (tab) => () => sorterFrom(card, tab, () => showSortMenu(card, back));
    box.append(el('div', { className: 'xfw-lines xfw-sortmenu' }, [
      lineRow('', SORT_NAME.one, go('one'), todo.tags ? `${todo.tags} 张没贴标签 ›` : '都贴好啦 ›'),
      lineRow('', SORT_NAME.ai, go('ai'), wait ? `${wait} 张等你点头 ›` : '›'),
      lineRow('', SORT_NAME.zone, go('zone'), `${schemeEntries(store.scheme).length} 个词 ›`),
      lineRow('', SORT_NAME.ver, go('ver'), '›'),
      lineRow('', SORT_NAME.write, go('write'), todo.write ? `还有 ${todo.write} 张 ›` : '都写好啦 ›'),
    ]));
  }
  function showSorter(card, tab, startAt) {
    const keepY = sorterShown && sorterShown.card === card && sorterShown.tab === tab && sorterShown.box.isConnected ? sorterShown.box.scrollTop : 0;
    card.innerHTML = '';
    header(card, tab === 'ai' ? [bunIcon(), SORT_NAME.ai] : SORT_NAME[tab] || SORT_NAME.zone, () => (sorterHome ? sorterHome() : showHome(card)));
    const store = loadStore();
    const box = scrollBox();
    box.style.gap = '12px';
    card.append(box);
    if (tab === 'one') sortOne(card, box, store, startAt);
    else if (tab === 'ver') sortVersions(card, box, store);
    else if (tab === 'ai') sortAi(card, box, store);
    else if (tab === 'write') sortWrite(card, box, store);
    else schemeSettings(card, box, store);
    if (keepY) box.scrollTop = keepY;
    sorterShown = { card, tab, box };
  }

  let queue = null; // 进入「一张张分」时排好的队，分完一张不会让后面的卡跳位置
  function sortOne(card, box, store, startAt) {
    if (!queue || startAt === undefined) {
      queue = cardList().filter((c) => !hasScheme(store, c.avatar)).sort((a, b) => b.last - a.last || b.added - a.added).map((c) => c.avatar);
    }
    let i = Math.min(startAt || 0, Math.max(0, queue.length - 1));
    const left = () => cardList().filter((c) => !hasScheme(store, c.avatar)).length;
    if (!queue.length) {
      box.append(bunSay('所有卡都贴上新标签啦～', { padding: '12px 2px', fontSize: '1em' }));
      return;
    }
    const paint = async () => {
      box.innerHTML = '';
      const av = queue[i];
      const idx = charIndex(av);
      if (idx < 0) {
        queue.splice(i, 1);
        if (!queue.length) return showSorter(card, 'one');
        i = Math.min(i, queue.length - 1);
        return paint();
      }
      try {
        await ctx().unshallowCharacter?.(charIndex(av));
      } catch (e) { /* 用简要信息 */ }
      const c = chars()[charIndex(av)];
      const name = String(c.name || '');
      box.append(
        el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '0.8em', opacity: '0.7' } }, [
          el('span', { textContent: `第 ${i + 1} / ${queue.length} 张` }),
          el('span', { textContent: `没贴新标签还剩 ${left()} 张` }),
        ]),
      );
      const favOn = isFav(c);
      box.append(
        el('div', { style: { display: 'flex', gap: '12px', alignItems: 'center' } }, [
          Object.assign(img(thumbUrl('avatar', av), '62px'), { style: 'width:62px;height:80px;object-fit:cover;border-radius:8px;flex-shrink:0;border:1px solid var(--SmartThemeBorderColor,#555)' }),
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('div', { textContent: name, style: { fontWeight: 'bold', fontSize: '1.05em', wordBreak: 'break-all' } }),
            muted(`上次聊天：${ago(Number(c.date_last_chat) || 0)}`),
            el('span', {
              textContent: '看完整档案 ›', onclick: () => showProfile(card, av, () => showSorter(card, 'one', i)),
              style: { fontSize: '0.8em', color: 'var(--SmartThemeQuoteColor, #c8885a)', cursor: 'pointer' },
            }),
          ]),
          chip(favOn ? '⭐ 在追' : '☆ 在追', favOn, async () => {
            try {
              await setFav(av, !favOn);
            } catch (e) {
              toast('error', errText(e));
            }
            paint();
          }),
        ]),
      );
      const peek = fill(c.data?.creator_notes || c.creatorcomment || c.first_mes || c.description || '', name).replace(/\s+/g, ' ').trim();
      if (peek) {
        box.append(el('div', {
          textContent: peek.length > 120 ? peek.slice(0, 120) + '……' : peek,
          style: { fontSize: '0.85em', lineHeight: '1.55', opacity: '0.8', padding: '8px 10px', borderRadius: '8px', border: '1px dashed var(--SmartThemeBorderColor, #555)' },
        }));
      }
      box.append(muted('贴上标签（每组都可以多选）'));
      const holder = el('div', { style: { marginTop: '-4px' } });
      const paintPicker = () => {
        holder.innerHTML = '';
        holder.append(tagPicker(store, av, paintPicker));
      };
      paintPicker();
      box.append(holder);
      box.append(
        el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px', marginTop: '4px' } }, [
          btn('‹ 上一张', () => { if (i > 0) { i--; paint(); } else toast('info', '已经是第一张了'); }, { textAlign: 'center' }),
          btn('💬 打开', () => openCard(av).catch((e) => toast('error', errText(e))), { textAlign: 'center' }),
          btn('下一张 ›', () => { if (i < queue.length - 1) { i++; paint(); } else toast('success', '这一轮看完啦～'); }, { textAlign: 'center', fontWeight: 'bold' }),
        ]),
      );
    };
    paint();
  }

  // ==========================================================
  //  AI 分类：副 API 只读卡本身的内容（名字、作者备注、设定、开场白，作者写在卡里的标签当参考），
  //  不看小凡贴过的标签；只能从方案里挑词，方案里没有的单独列成「新词建议」，点头了才加
  // ==========================================================
  // 每次请求带几张卡：按次收费的接口带得越多越省；带得多时每张卡摘得短一点，免得超出模型一次能读的长度
  const BATCH_OPTS = [4, 10, 20, 50, 0]; // 0 = 全部一次
  const batchOf = (store) => (BATCH_OPTS.includes(store.ai.batch) ? store.ai.batch : 4);
  const CLIPS = [
    [4, { notes: 500, desc: 1500, pers: 300, scen: 400, first: 700, book: 1500 }],
    [10, { notes: 400, desc: 1000, pers: 200, scen: 300, first: 500, book: 1000 }],
    [20, { notes: 300, desc: 700, pers: 150, scen: 200, first: 350, book: 600 }],
    [Infinity, { notes: 250, desc: 450, pers: 100, scen: 150, first: 250, book: 400 }],
  ];
  // 世界书：off = 不读，thin = 卡本身内容太少（只有占位开场白之类）时读，all = 每张都读
  const BOOK_OPTS = [['off', '不读'], ['thin', '内容少时读'], ['all', '每张都读']];
  const bookMode = (store) => (BOOK_OPTS.some(([k]) => k === store.ai.book) ? store.ai.book : 'thin');
  async function bookEntries(name) {
    if (hasTH('getWorldbook')) {
      return ((await TH.getWorldbook(name)) || []).map((e) => ({ title: e.name, content: e.content, on: e.enabled !== false, constant: e.strategy?.type === 'constant' }));
    }
    if (hasTH('getLorebookEntries')) {
      return ((await TH.getLorebookEntries(name)) || []).map((e) => ({ title: e.comment, content: e.content, on: e.enabled !== false, constant: e.type === 'constant' }));
    }
    const r = await P.fetch(stUrl('api/worldinfo/get'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ name }) });
    if (!r.ok) return [];
    const j = await r.json();
    return Object.values(j.entries || {}).map((e) => ({ title: e.comment, content: e.content, on: !e.disable, constant: !!e.constant }));
  }
  // 摘一段世界书：常驻的条目先放，每条摘一点，放不下的只列标题
  function bookExcerpt(entries, budget) {
    const list = entries.filter((e) => e.on && String(e.content || '').trim()).sort((a, b) => Number(!!b.constant) - Number(!!a.constant));
    const lines = [];
    const rest = [];
    let used = 0;
    const each = Math.max(120, Math.floor(budget / 4));
    for (const e of list) {
      const t = String(e.title || '').trim();
      const c = String(e.content).replace(/\s+/g, ' ').trim();
      if (used < budget) {
        const take = Math.min(c.length, each, budget - used);
        lines.push(`【${t || '条目'}】${c.slice(0, take)}${c.length > take ? '……' : ''}`);
        used += take;
      } else if (t) rest.push(t);
    }
    if (rest.length) lines.push(`其他条目：${rest.slice(0, 30).join('、')}`);
    return lines.join('\n');
  }
  const clipsFor = (n) => CLIPS.find(([max]) => n <= max)[1];
  // 每张卡都读全文：作者备注、设定、开场白、读到的世界书都整段发，不因为一次带得多就截短（她用的是按次收费的接口）
  const FULL = { notes: Infinity, desc: Infinity, pers: Infinity, scen: Infinity, first: Infinity, book: Infinity };
  const clipsOf = () => FULL;
  const HINTS = {
    BG: '男女向', BL: '男男向', 限左: '卡里的角色只当左位（攻）', 限右: '卡里的角色只当右位（受）', 全性向: '不限 user 的性别和性向',
    多人卡: '卡里有好几个主要角色', 大世界: '以世界观为主、角色很多的开放世界',
  };
  // 发给 AI 之前把露骨的字词换成 □：分类用不着这些词，少发它们也少触发模型的内容审核（可以在 AI 分类页关掉）
  const TAME_WORDS = [
    '性交', '做爱', '交合', '交媾', '性爱', '性器', '下体', '肏', '屌', '鸡巴', '阴茎', '阳具', '肉棒', '龟头', '阴蒂', '阴唇', '阴道', '小穴', '蜜穴', '花穴', '骚穴', '后穴', '菊穴',
    '乳头', '乳尖', '奶头', '巨乳', '精液', '射精', '内射', '潮吹', '淫水', '淫荡', '淫乱', '淫靡', '自慰', '手淫', '口交', '肛交', '抽插', '勃起', '春药', '媚药',
    '强奸', '轮奸', '奸淫', '性奴', '肉便器', '全裸', '色情', 'R18', '18禁',
  ];
  const TAME_RE = new RegExp(TAME_WORDS.join('|') + '|\\b(?:sex\\w*|fuck\\w*|cock|dick|pussy|cum|nsfw|nude|naked|rape\\w*|orgasm\\w*|penis|vagina|nipples?|erotic\\w*|horny|slut\\w*|whore\\w*|bdsm)\\b', 'gi');
  // 三种发法：用 □ 遮掉（默认）/ 整句去掉（含露骨字词的句子、NSFW 小标题下面那一段整个拿掉）/ 原样发
  //  store.ai.tame：true | 'cut' | false
  let tameOn = true;
  let cutOn = false;
  const tameMode = (store) => (store.ai.tame === 'cut' ? 'cut' : store.ai.tame === false ? 'raw' : 'tame');
  const setTame = (store) => {
    const m = tameMode(store);
    tameOn = m !== 'raw';
    cutOn = m === 'cut';
  };
  const TAME_OPTS = [['tame', '用 □ 遮掉'], ['cut', '整句去掉'], ['raw', '原样发']];
  const pickTame = (store, k) => { store.ai.tame = k === 'cut' ? 'cut' : k === 'tame'; };
  const TAME_TEST = new RegExp(TAME_RE.source, 'i');
  // 作者常把 NSFW 设定写在人设里：「性癖：」「【NSFW】」这种小标题。标题后面直接跟着内容的，只去这一行；
  // 只有标题的，下面那一段（到空行或者下一个小标题为止）都去掉。其余行里，含露骨字词的句子去掉
  const NSFW_HEAD = /^[\s【\[（(<#*>\-·•]*(?:nsfw|r-?18|18禁|🔞|性癖|性偏好|性经验|性经历|性习惯|性生活|性爱|性方面|xp|敏感(?:点|带|部位)|床上|床事|床笫|情事|房事|sex\w*|kinks?|fetish\w*)[\s】\]）)>*]*(?:[:：]|$)/i;
  const HEAD_LIKE = /^(?:[【\[#<]|\*\*|[^\s：:，。！？「」]{1,10}[:：])/;
  function cutNsfw(text) {
    const out = [];
    let cut = 0;
    let inSec = false;
    for (const line of String(text || '').split('\n')) {
      const s2 = line.trim();
      if (!s2) {
        inSec = false;
        out.push(line);
        continue;
      }
      if (NSFW_HEAD.test(s2)) {
        cut++;
        inSec = !s2.replace(NSFW_HEAD, '').trim();
        continue;
      }
      if (inSec) {
        if (HEAD_LIKE.test(s2)) inSec = false;
        else {
          cut++;
          continue;
        }
      }
      if (!TAME_TEST.test(line)) {
        out.push(line);
        continue;
      }
      const parts = line.match(/[^。！？；!?;…]+[。！？；!?;…」』”]*|[。！？；!?;…」』”]+/g) || [line];
      const keep = parts.filter((x) => !TAME_TEST.test(x));
      cut += parts.length - keep.length;
      if (keep.join('').trim()) out.push(keep.join(''));
    }
    return { text: out.join('\n').replace(/\n{3,}/g, '\n\n'), cut };
  }
  const tame = (t) => {
    const v = cutOn ? cutNsfw(t).text : String(t || '');
    return tameOn ? v.replace(TAME_RE, '□') : v;
  };
  // 整理用的小兔设定：小兔分类、写简介、写悬念共用；每条都能关、能改。规则和输出格式锁着
  //  store.orgPre = { mods: { id: { on, text } }, add: '' }
  const ORG_MODS = [
    { id: 'who', n: '00 身份', t: '你是「小兔」，在帮一位成年用户整理她自己收藏的 SillyTavern 角色卡（虚构的角色扮演设定）：贴分类标签、写一句话简介、写一句话悬念，方便她以后挑卡。角色扮演里，char 是卡里的角色，由 AI 扮演；user 是她自己扮演的角色。' },
    { id: 'line', n: '01 分寸', t: '角色卡是虚构设定，里面可能有成人向、黑暗或者虐心的内容，这很正常，都是她自己的收藏。你做的是归档和概括：不需要复述、续写或评价卡的内容，也不写露骨的性描写和血腥细节；碰到这类设定，用概括的说法带过就好，比如「关系逐渐失控」「有一段不堪的过去」。照常把每张卡整理完，不用另外加提醒或说明。' },
    { id: 'sum', n: '02 简介的写法', t: '简介的写法：每张 70～120 字，主要角色是谁（身份、和 user 的关系）、在什么背景下、故事的看点或核心矛盾是什么。多人卡、大世界卡就说清楚是什么样的群像或世界。用平实的说法概括，不照抄原文。实在读不出内容的卡，简介写「内容太少，看不出来」。' },
    { id: 'tease', n: '03 悬念的写法', t: '悬念的写法：悬念是她走进「私人书房」时，小兔讲给她听的第一句话，像说书人开场。一句话，20～45 字，只讲这张卡最勾人的那个钩子（身份、处境、核心矛盾），可以用「听说」「从前」「有人说」这类口吻开头。不出现任何人名、卡名、门派名、地名，不透露结局和反转，用「……」收尾留个口子。不要写成简介，不要写「这是一个……的故事」。例：听说有个男人，为了飞升，亲手杀了自己的妻子……' },
  ];
  const orgPre = (store) => {
    const p = store.orgPre && typeof store.orgPre === 'object' ? store.orgPre : (store.orgPre = {});
    if (!p.mods || typeof p.mods !== 'object') p.mods = {};
    if (typeof p.add !== 'string') p.add = '';
    return p;
  };
  const modIn = (pre, m) => {
    const x = pre.mods[m.id] || {};
    return { on: x.on !== false, text: typeof x.text === 'string' ? x.text : m.t, changed: typeof x.text === 'string' && x.text !== m.t };
  };
  // need = { sum, tease }：这一趟要不要写简介、悬念（不写的那条设定就不发）
  function orgSys(store, need, rules) {
    const pre = orgPre(store);
    const parts = [];
    for (const m of ORG_MODS) {
      if ((m.id === 'sum' && !need.sum) || (m.id === 'tease' && !need.tease)) continue;
      const x = modIn(pre, m);
      if (x.on && x.text.trim()) parts.push(x.text.trim());
      else if (m.id === 'sum') parts.push('简介的写法：70～120 字，概括这张卡在讲什么。');
      else if (m.id === 'tease') parts.push('悬念的写法：一句 20～45 字的说书开场，不出现名字，不剧透。');
    }
    const add = pre.add.trim();
    return [...parts, add ? `她的补充：\n${add}` : '', maskNote(), rules].filter(Boolean).join('\n\n');
  }
  // 小兔分类顺手写什么：store.ai.with = { sum, tease }，默认都写
  const withOf = (store) => {
    const w = store.ai.with && typeof store.ai.with === 'object' ? store.ai.with : (store.ai.with = {});
    return { sum: w.sum !== false, tease: w.tease !== false };
  };
  // 一句话悬念（私人书房里小兔讲的第一句）：{ 头像: { t, by: 'card' 读整张卡 | 'sum' 只看简介, at } }
  const teases = (store) => (store.tease && typeof store.tease === 'object' && !Array.isArray(store.tease) ? store.tease : (store.tease = {}));
  // 字段里写的是道歉、拒绝，不算写成
  const THIN_RE = /内容太少|看不出来/;
  // 写不了的卡：同一张「确定是它」的失败攒到两次（同一批别的卡写成了就它没写成，或者单独一张发过去的），
  // 放进「写不了的」，不再算进「没有简介 / 没有悬念」。一整批都被拦的分不清是谁，不记到任何一张头上。写成了自动放回去
  //  store.writeFail = { 头像: 次数 }；store.writeSkip = { 头像: { at } }
  const writeFails = (store) => (store.writeFail && typeof store.writeFail === 'object' ? store.writeFail : (store.writeFail = {}));
  const writeSkips = (store) => (store.writeSkip && typeof store.writeSkip === 'object' ? store.writeSkip : (store.writeSkip = {}));
  const isSkipped = (store, av) => !!writeSkips(store)[av];
  // 存的时候最多留多少字：设定里的字数可以自己改（她把简介改成了 70～120 字），这里留足余量，免得被截断
  const SUM_MAX = 300;
  const TEASE_MAX = 200;
  const REFUSE_RE = /抱歉|无法(?:协助|提供|完成|生成|满足)|不能(?:协助|提供|生成)|I can(?:'|no)t|I'm sorry|as an AI/i;
  const maskNote = () => (cutOn ? '资料里露骨的句子已经去掉了，个别字词用 □ 代替，按上下文理解就好。' : tameOn ? '资料里部分露骨的字词已经用 □ 代替，按上下文理解就好。' : '');
  // 系统提示：按标签表的分组顺序一组一组判断（默认 性向 → 规模 → 题材 → 元素），拿不准的那组空着、写一句原因
  function aiSys(store, sc, need = withOf(store)) {
    const names = sc.groups.map((g) => g.name);
    const order = names.join(' → ');
    // 例子：第一组拿不准（空着、写原因），倒数第二组有题材，最后一组有元素
    const example = '{' + names.map((n, i) => `"${n}":${i === names.length - 1 && i > 0 ? '["火葬场"]' : i === names.length - 2 && i > 0 ? '["宫斗"]' : '[]'}`).join(',') + '}';
    const unsureEx = names[0] ? `{"${names[0]}":"卡里没写 user 的性别"}` : '{}';
    const fields = `${need.sum ? ',"why":"一句话简介"' : ''}${need.tease ? ',"tease":"一句话悬念"' : ''}`;
    return orgSys(store, need, `【角色卡分类规则】
1. 每张卡都按【标签表】的分组顺序，一组一组判断：${order}。
2. 只能从【标签表】里挑词，一字不差地照抄；每一组都可以选好几个，也可以一个都不选。
3. 某一组拿不准时，那一组留空，并在 unsure 里写一句原因（10～30 字，说清楚缺了什么信息、或者两种都有可能）；看得准的组不用写。只有「看不出来」才算拿不准：比如规模组都不沾就是单人卡，不算拿不准。
4. 题材分大类和小类：看得出小类就只写小类（系统会自动带上大类）；只能看出大类就只写大类。
5. 元素只写从设定、关系、开场白里明显看得出来的，最多 5 个。
6. 「作者写的标签」只是参考，一切以卡的内容为准；有的卡会附上「世界书摘录」（这张卡自带的世界书），一样可以拿来判断。
7. 卡里有很明显、但标签表里没有的元素或题材，可以写进 new（每张最多 2 个，用常见说法，2～5 个字），并写明放进哪一组；不要硬造。
8. 只输出 JSON，不要别的话，tags 按上面的分组顺序写，格式：
{"cards":[{"i":1,"tags":${example},"unsure":${unsureEx},"new":[{"g":"元素","n":"替身文"}]${fields}}]}${need.sum ? '\nwhy 是这张卡的一句话简介，按上面「简介的写法」写。' : ''}${need.tease ? '\ntease 是这张卡的一句话悬念，按上面「悬念的写法」写。' : ''}`);
  }
  const clip = (t, n) => {
    const v = String(t || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    return v.length > n ? v.slice(0, n) + '……' : v;
  };
  function schemeTable(sc) {
    const word = (it) => (HINTS[it.n] ? `${it.n}（${HINTS[it.n]}）` : it.n);
    return sc.groups.map((g) => {
      const head = `${g.name}${g.note ? `（${g.note}）` : ''}`;
      if (g.nest) return `${head}：\n` + g.items.map((it) => `  ${it.n} › ${(it.kids || []).map(word).join('、') || '（没有小类）'}`).join('\n');
      return `${head}：${g.items.map(word).join('、')}`;
    }).join('\n');
  }
  // 开场白、设定里整段 HTML（美化过的开场、小剧场、播放器）：去掉样式、脚本和标签，只留看得见的字
  function plainText(t) {
    const v = String(t || '');
    if (!/<\/?[a-z][^>]*>|```/i.test(v)) return v;
    return v.replace(/```[a-z]*\n?/gi, '').replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(?:p|div|li|h\d|tr|section|article)>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
      .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  }
  // mode：世界书 off 不读 / thin 卡太短时读 / all 都读；greet：带上全部备选开场白
  async function cardText(av, L = CLIPS[0][1], mode = 'thin', { greet = false } = {}) {
    try {
      await ctx().unshallowCharacter?.(charIndex(av));
    } catch (e) { /* 读不全就用现有的 */ }
    const c = chars()[charIndex(av)];
    if (!c) return '';
    const d = { ...c, ...(c.data && typeof c.data === 'object' ? c.data : {}) };
    const own = (Array.isArray(d.tags) ? d.tags : []).map(String).filter(Boolean).slice(0, 15);
    const notes = d.creator_notes || c.creatorcomment;
    // 卡本身内容太少（设定很短、开场白只是占位）时，去读它自带的世界书
    let book = '';
    const core = [d.description, d.scenario, d.personality].map((x) => String(x || '')).join('').replace(/\{\{[^}]+\}\}/g, '').replace(/\s+/g, '').length;
    const firstLen = String(d.first_mes || '').replace(/\s+/g, '').length;
    if (mode === 'all' || (mode === 'thin' && (core < 300 || firstLen < 50))) {
      try {
        const name = d.extensions?.world || c.data?.extensions?.world;
        let entries = name && (await allBookNames()).includes(name) ? await bookEntries(name) : [];
        if (!entries.length && Array.isArray(d.character_book?.entries)) {
          entries = d.character_book.entries.map((e) => ({ title: e.comment || e.name, content: e.content, on: e.enabled !== false, constant: !!e.constant }));
        }
        book = bookExcerpt(entries.map((e) => ({ ...e, content: plainText(e.content) })), L.book);
      } catch (e) { /* 读不到世界书就只看卡 */ }
    }
    return tame([
      `名字：${c.name}`,
      own.length ? `作者写的标签（参考）：${own.join('、')}` : '',
      notes ? `作者备注：${clip(plainText(notes), L.notes)}` : '',
      d.description ? `设定：${clip(plainText(d.description), L.desc)}` : '',
      d.personality ? `性格：${clip(plainText(d.personality), L.pers)}` : '',
      d.scenario ? `场景：${clip(plainText(d.scenario), L.scen)}` : '',
      d.first_mes ? `开场白：${clip(plainText(d.first_mes), L.first)}` : '',
      ...(greet ? (Array.isArray(d.alternate_greetings) ? d.alternate_greetings : []).map((g, k) => (String(g || '').trim() ? `备选开场白 ${k + 1}：${clip(plainText(g), L.first)}` : '')) : []),
      book ? `世界书${L.book === Infinity ? '' : '摘录'}：\n${book}` : '',
    ].filter(Boolean).join('\n'));
  }
  // 从 start 那个「{」开始，找到和它配对的「}」（跳过字符串里的括号）
  function matchBrace(t, start) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < t.length; i++) {
      const ch = t[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) return i;
    }
    return -1;
  }
  function parseAi(text) {
    const t = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/```(?:json)?/gi, '');
    const a = t.indexOf('{');
    if (a < 0) return null;
    const b = t.lastIndexOf('}');
    if (b > a) {
      try {
        const j = JSON.parse(t.slice(a, b + 1));
        if (Array.isArray(j.cards)) return j.cards;
      } catch (e) { /* 下面一张张抠 */ }
    }
    // 回答被截断了、或者格式有点歪：把完整的那几张卡一张张抠出来，抠到多少算多少
    const out = [];
    const re = /\{\s*"i"\s*:/g;
    let m;
    while ((m = re.exec(t))) {
      const end = matchBrace(t, m.index);
      if (end < 0) break;
      try {
        out.push(JSON.parse(t.slice(m.index, end + 1)));
      } catch (e) { /* 这张坏了，跳过 */ }
      re.lastIndex = end + 1;
    }
    return out.length ? out : null;
  }
  // AI 的回答用不了时，说清楚它回了什么、可能是为什么
  function badAnswer(text, finish) {
    const f = String(finish || '').toLowerCase();
    const raw = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/\s+/g, ' ').trim();
    if (/filter|safety|prohibit|block|recitation/.test(f) || !raw) {
      return `AI 什么都没回${f ? `（${finish}）` : ''}：多半是被模型的内容审核拦下了，世界书里的露骨内容最容易触发。试试把「世界书」改成「内容少时读」或「不读」，或者换个模型`;
    }
    if (f === 'length' || f === 'max_tokens' || (raw.includes('{') && !raw.includes('}'))) return 'AI 的回答太长、写到一半被截断了：把「每次带」调小一点';
    return `AI 回的不是 JSON（它说：「${raw.slice(0, 50)}${raw.length > 50 ? '…' : ''}」）：可能是拒绝回答，试试换个模型，或者把「世界书」改成「内容少时读」`;
  }
  function normSug(store, r) {
    const sc = store.scheme;
    const tags = [];
    const neu = [];
    const elem = sc.groups.find((g) => g.name === '元素') || sc.groups[sc.groups.length - 1];
    const take = (n, g) => {
      const e = findEntry(sc, n);
      if (e) {
        if (!tags.includes(e.it.n)) tags.push(e.it.n);
      } else if (n.length <= 12 && !neu.some((x) => sameName(x.n, n))) neu.push({ g: (g || elem)?.id, n });
    };
    // 按组写的：{ 性向: [...], 规模: [...], ... }；老格式是一整个数组
    const raw = r.tags && typeof r.tags === 'object' && !Array.isArray(r.tags) ? Object.values(r.tags).flat() : [].concat(r.tags || []);
    for (const x of raw) {
      const n = String(x || '').split(/[›>]/).pop().trim();
      if (n) take(n, null);
    }
    const unsure = [];
    if (r.unsure && typeof r.unsure === 'object') {
      const pairs = Array.isArray(r.unsure) ? r.unsure.map((u) => [u?.g || u?.group, u?.why || u?.reason]) : Object.entries(r.unsure);
      for (const [gname, why] of pairs) {
        const g = sc.groups.find((gg) => sameName(gg.name, gname || ''));
        const w = String(why || '').trim().slice(0, 60);
        if (w) unsure.push({ g: g ? g.id : null, gn: g ? g.name : String(gname || ''), why: w });
      }
    }
    for (const x of [].concat(r.new || [])) {
      const n = String(typeof x === 'string' ? x : x?.n || x?.name || '').trim();
      const g = x && typeof x === 'object' ? sc.groups.find((gg) => sameName(gg.name, x.g || x.group || '')) : null;
      if (n) take(n, g);
    }
    return { t: Date.now(), tags, neu: neu.slice(0, 3), unsure, why: String(r.why || '').slice(0, SUM_MAX), off: [] };
  }
  // AI 写的一句话简介：{ 头像文件名: 简介 }，分类时顺手写，也可以在抽卡页、整理页单独补
  const sums = (store) => (store.sum && typeof store.sum === 'object' && !Array.isArray(store.sum) ? store.sum : (store.sum = {}));
  const SUM_BATCH = 50; // 简介一次最多写这么多张，再多 AI 的回答会太长
  // failed：上一轮没写成的卡（整批被拦、漏写、写成了道歉）；what / src 记着上一轮写的是什么、读的是什么
  const sumRun = { on: false, stop: false, done: 0, total: 0, err: '', fails: 0, failed: [], what: 'both', src: 'card', book: 'all' };
  let sumPaint = null;
  function writeSys(store, need, src) {
    const fields = `${need.sum ? ',"sum":"简介"' : ''}${need.tease ? ',"tease":"悬念"' : ''}`;
    const rules = [
      src === 'sum' ? '这一批只给了每张卡之前写好的一句话简介，照着简介来写悬念就好。' : '每张卡读完再写，抓住这张卡自己的设定：换一张卡就不成立，才算写准了。',
      '每张卡都要写，i 是卡的序号。',
      `只输出 JSON，不要别的话：{"cards":[{"i":1${fields}}]}`,
    ];
    return orgSys(store, need, '【写简介和悬念的规则】\n' + rules.map((r, k) => `${k + 1}. ${r}`).join('\n'));
  }
  // what：both 简介 + 悬念 / tease 只写悬念 / sum 只写简介；src：card 读整张卡 / sum 只看简介（写悬念用，便宜、不容易被拦）
  async function runSum(store, avs, { what = 'both', src = 'card', size: one = 0, book = bookMode(store), greet = false } = {}) {
    if (sumRun.on || !avs.length) return;
    if (what === 'sum') src = 'card';
    const need = { sum: what !== 'tease' && src === 'card', tease: what !== 'sum' };
    if (src === 'sum') avs = avs.filter((av) => sums(store)[av]);
    if (!avs.length) return;
    Object.assign(sumRun, { on: true, stop: false, done: 0, total: avs.length, err: '', fails: 0, failed: [], what, src, book, greet });
    setTame(store);
    sumPaint?.();
    const size = one || Math.min(batchOf(store) || SUM_BATCH, SUM_BATCH);
    const L = clipsOf(store, size);
    for (let i = 0; i < avs.length && !sumRun.stop; i += size) {
      const part = avs.slice(i, i + size);
      let reply;
      try {
        let user;
        if (src === 'sum') {
          user = '【简介】' + part.map((av, k) => `\n#${k + 1} ${tame(fill(sums(store)[av], chars()[charIndex(av)]?.name || ''))}`).join('');
        } else {
          const texts = [];
          for (const av of part) texts.push(await cardText(av, L, book, { greet }));
          user = '【角色卡】' + part.map((av, k) => `\n#${k + 1}\n${texts[k] || '（读不到内容）'}`).join('\n');
        }
        reply = await Judge.chat([{ role: 'system', content: writeSys(store, need, src) }, { role: 'user', content: user }], Judge.apiFor('sum'), part.length > 10 ? 420000 : 180000);
      } catch (e) {
        sumRun.err = errText(e);
        break;
      }
      const got = new Set();
      for (const r of parseAi(reply.text) || []) {
        const av = part[(Number(r.i) || 0) - 1];
        if (!av) continue;
        let ok = true;
        if (need.sum) {
          const t = String(r.sum || r.why || '').trim();
          if (t && !REFUSE_RE.test(t) && !THIN_RE.test(t)) sums(store)[av] = t.slice(0, SUM_MAX);
          else ok = false;
        }
        if (need.tease) {
          const t = String(r.tease || '').trim();
          if (t && !REFUSE_RE.test(t)) teases(store)[av] = { t: t.slice(0, TEASE_MAX), by: src, at: Date.now() };
          else ok = false;
        }
        if (ok) got.add(av);
      }
      const miss = part.filter((av) => !got.has(av));
      const WF = writeFails(store);
      const WK = writeSkips(store);
      for (const av of got) {
        delete WF[av];
        delete WK[av];
      }
      if (got.size || part.length === 1) {
        for (const av of miss) {
          WF[av] = (WF[av] || 0) + 1;
          if (WF[av] >= 2) WK[av] = { at: Date.now() };
        }
      }
      if (miss.length) {
        sumRun.fails += miss.length;
        sumRun.failed.push(...miss);
        // 这一页没有「世界书」那行，提示换成「读什么」的说法
        if (!got.size) sumRun.err = badAnswer(reply.text, reply.finish).replace(/把「世界书」改成「内容少时读」(?:或「不读」)?/, '把「读什么」换成「只读人设」，或者用下面的「改用简介写悬念」');
      }
      saveStore(store);
      sumRun.done = i + part.length;
      sumPaint?.();
    }
    sumRun.on = false;
    sumPaint?.();
  }
  const aiRun = { on: false, stop: false, done: 0, total: 0, err: '' };
  let aiPaint = null; // 「AI 分类」页开着时用来刷新
  let aiRange = 'none'; // none = 没贴新标签的，all = 全部，new = 刚导入的，one = 指定的那张
  let aiTarget = [];
  // 指定的卡分完了（应用或跳过）就从「指定」里拿掉，都拿掉了这一栏就不显示
  function dropTarget(av) {
    if (!aiTarget.includes(av)) return;
    aiTarget = aiTarget.filter((x) => x !== av);
    if (!aiTarget.length && aiRange === 'one') aiRange = 'none';
  }
  let lastImported = [];
  async function runAi(store, avs) {
    if (aiRun.on || !avs.length) return;
    Object.assign(aiRun, { on: true, stop: false, done: 0, total: avs.length, err: '', fails: [] });
    setTame(store);
    aiPaint?.();
    const size = batchOf(store) || avs.length;
    const L = clipsOf(store, size);
    const need = withOf(store);
    for (let i = 0; i < avs.length && !aiRun.stop; i += size) {
      const part = avs.slice(i, i + size);
      let reply;
      try {
        const texts = [];
        for (const av of part) texts.push(await cardText(av, L, bookMode(store)));
        const user = `【标签表】\n${schemeTable(store.scheme)}\n\n【角色卡】` + part.map((av, k) => `\n#${k + 1}\n${texts[k] || '（读不到内容）'}`).join('\n');
        reply = await Judge.chat([{ role: 'system', content: aiSys(store, store.scheme, need) }, { role: 'user', content: user }], Judge.apiFor('sort'), part.length > 10 ? 420000 : 180000);
      } catch (e) {
        // 连不上、密钥不对、没余额这类：后面的也不会成功，停下
        aiRun.err = errText(e) + (size > 10 ? '（一次带的卡多，也可能是超出了模型一次能读的长度，可以把「每次带」调小一点再试）' : '');
        break;
      }
      // 回答用不了（被审核拦下、被截断、不是 JSON）：记下来，接着分下一批
      const cards = parseAi(reply.text);
      let got = 0;
      for (const r of cards || []) {
        const av = part[(Number(r.i) || 0) - 1];
        if (av && need.sum && String(r.why || '').trim() && !REFUSE_RE.test(r.why)) sums(store)[av] = String(r.why).trim().slice(0, SUM_MAX); // 简介留着给「问问 AI」用
        if (av && need.tease && String(r.tease || '').trim() && !REFUSE_RE.test(r.tease)) teases(store)[av] = { t: String(r.tease).trim().slice(0, TEASE_MAX), by: 'card', at: Date.now() };
        if (av && !store.ai.sug[av]) {
          store.ai.sug[av] = normSug(store, r);
          got++;
        }
      }
      if (!cards) aiRun.fails.push({ n: part.length, why: badAnswer(reply.text, reply.finish) });
      else if (got < part.length) aiRun.fails.push({ n: part.length - got, why: String(reply.finish).toLowerCase() === 'length' ? 'AI 的回答太长被截断了，后面几张没写完：把「每次带」调小一点' : 'AI 漏掉了这几张' });
      saveStore(store);
      aiRun.done = i + part.length;
      aiPaint?.();
    }
    aiRun.on = false;
    aiPaint?.();
  }
  // 建议里的词现在对应方案里的哪个（新词被点头加进方案以后也算）
  const sugWords = (store, sg) => {
    const all = schemeEntries(store.scheme);
    const pos = (e) => all.findIndex((x) => x.it === e.it);
    const seen = new Set();
    return [...sg.tags, ...sg.neu.map((x) => x.n)].map((n) => findEntry(store.scheme, n)).filter((e) => e && !seen.has(e.it) && seen.add(e.it))
      .sort((a, b) => pos(a) - pos(b)); // 按方案的顺序：性向 → 规模 → 题材 → 元素
  };
  async function applySug(store, av, mode) {
    const sg = store.ai.sug[av];
    if (!sg) return;
    const want = sugWords(store, sg).filter((e) => !sg.off.includes(e.it.n));
    if (mode === 'replace') {
      // 覆盖：方案里的标签先撕掉（旧标签不动），再贴 AI 给的
      const ids = schemeIdSet(store.scheme);
      const keep = new Set();
      for (const e of want) {
        if (e.it.id) keep.add(e.it.id);
        if (e.parent?.id) keep.add(e.parent.id);
      }
      for (const id of cardTagIds(av).filter((x) => ids.has(x) && !keep.has(x))) await putTag(av, id, false);
    }
    for (const e of want) {
      if (e.parent) await putTag(av, ensureTag(store, e.g, e.parent).id, true);
      await putTag(av, ensureTag(store, e.g, e.it).id, true);
    }
    delete store.ai.sug[av];
    dropTarget(av);
    saveStore(store);
  }

  // ---------- 简介悬念：单独写简介、悬念；读整张卡，被拦的可以改成只看简介 ----------
  let writeRange = '';
  function sortWrite(card, box, store) {
    const again = () => showSorter(card, 'write');
    sumPaint = () => {
      if (box.isConnected) again();
      else sumPaint = null;
    };
    const sm = { fontSize: '0.85em', padding: '4px 11px' };
    const row = (label, ...kids) => el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [el('span', { textContent: label, style: { fontSize: '0.85em', opacity: '0.75' } }), ...kids]);
    const all = cardList();
    const live = new Set(all.map((c) => c.avatar));
    const S = sums(store);
    const T = teases(store);
    for (const av of Object.keys(T)) if (!live.has(av)) delete T[av];
    const what = ['both', 'tease', 'sum'].includes(store.ai.wWhat) ? store.ai.wWhat : 'both';
    const src = 'card';
    // 读什么：persona 只读人设（作者备注、设定、性格、场景、第一条消息）/ full 整张卡（再加全部备选开场白和卡绑的世界书）
    const read = store.ai.wRead === 'persona' ? 'persona' : 'full';
    const rd = read === 'full' ? { book: 'all', greet: true } : { book: 'off', greet: false };
    const ok = Judge.configuredFor('sum');
    box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em' } }, [
      el('span', { textContent: ok ? `✓ 用副 API：${String(Judge.apiFor('sum').model || '').trim()}` : Judge.useSmart('sum') ? '⚠ 小兔的副 API 还没填好' : '⚠ 还没设置副 API', style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
      linkText(ok ? '副 API 设置 ›' : '去设置 ›', () => Comp.apiSettings(card, () => showSorter(card, 'write'))),
    ]));
    box.append(bunSay('简介是一句话讲清这张卡在讲什么；悬念是小兔在「私人书房」讲给你听的第一句，不带名字、不剧透。读整张卡写得准；总被拦的卡，没写成时可以改用简介来写悬念。', { marginTop: '-6px', fontSize: '0.8em', opacity: '0.8', lineHeight: '1.6' }));
    const nSum = all.filter((c) => S[c.avatar]).length;
    const nTease = all.filter((c) => T[c.avatar]).length;
    box.append(muted(`${all.length} 张卡：${nSum} 张有简介 · ${nTease} 张有悬念`, { fontSize: '0.8em' }));
    // 写什么、读什么
    box.append(row('写什么：', capsule([['both', '简介 + 悬念'], ['tease', '只写悬念'], ['sum', '只写简介']], what, (k) => { store.ai.wWhat = k; saveStore(store); again(); }, { cls: 'xfw-writewhat', size: '0.8em', pad: '3px 10px' })));
    box.append(row('读什么：', capsule([['persona', '只读人设'], ['full', '整张卡']], read, (k) => { store.ai.wRead = k; saveStore(store); again(); }, { cls: 'xfw-writesrc', size: '0.8em', pad: '3px 10px' })));
    box.append(muted(read === 'persona' ? '只读角色设定和第一条消息（作者备注、标签也带上）' : '角色设定、全部开场白、卡绑的世界书都读，写得最准，也最长', { fontSize: '0.75em', marginTop: '-4px' }));
    // 给哪些卡写
    const base = src === 'sum' ? all.filter((c) => S[c.avatar]) : all;
    const pools = {};
    const WK = writeSkips(store);
    for (const av of Object.keys(WK)) if (!live.has(av)) delete WK[av];
    const skipped = all.filter((c) => WK[c.avatar]).map((c) => c.avatar);
    if (what !== 'sum') pools.noTease = ['没有悬念的', base.filter((c) => !T[c.avatar] && !WK[c.avatar]).map((c) => c.avatar)];
    if (src === 'card') pools.noSum = ['没有简介的', all.filter((c) => !S[c.avatar] && !WK[c.avatar]).map((c) => c.avatar)];
    pools.all = ['全部', base.map((c) => c.avatar)];
    if (skipped.length) pools.skip = ['写不了的', skipped];
    const lastFail = (sumRun.failed || []).filter((av) => live.has(av) && (src === 'card' || S[av]));
    if (lastFail.length && !sumRun.on) pools.fail = ['上一轮没写成的', lastFail];
    if (!pools[writeRange]) writeRange = Object.keys(pools)[0];
    const todo = pools[writeRange][1];
    box.append(row('给哪些卡：', ...Object.entries(pools).map(([k, [label, list]]) => chip(`${label} ${list.length}`, writeRange === k, () => { writeRange = k; again(); }, sm))));
    if (src === 'sum' && nSum < all.length) box.append(muted(`只看简介时，没有简介的 ${all.length - nSum} 张写不了，先给它们写简介。`, { fontSize: '0.75em', marginTop: '-4px' }));
    if (skipped.length && writeRange !== 'skip') box.append(muted(`${skipped.length} 张试了两次都没写成，放在「写不了的」里，不会再自动带上。`, { fontSize: '0.75em', marginTop: '-4px' }));
    if (writeRange === 'skip') {
      box.append(el('div', { className: 'xfw-writeskip', style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeBorderColor, #666)', fontSize: '0.85em' } }, [
        muted('这几张小兔试过都没写成。想再试就点下面的开始（写成了会自动放回去），或者一张张放回去。', { fontSize: '0.92em', lineHeight: '1.5' }),
        ...skipped.map((av) => el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          el('span', { textContent: chars()[charIndex(av)]?.name || av, style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
          sumRun.on ? null : linkText('放回去', () => {
            delete WK[av];
            delete writeFails(store)[av];
            saveStore(store);
            again();
          }),
        ].filter(Boolean))),
      ]));
    }
    if (sumRun.on) {
      const pct = sumRun.total ? Math.round((sumRun.done / sumRun.total) * 100) : 0;
      box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        el('div', { style: { flex: '1', height: '8px', borderRadius: '999px', border: '1px solid var(--SmartThemeBorderColor, #666)', overflow: 'hidden' } }, [
          el('div', { style: { width: pct + '%', height: '100%', background: 'var(--SmartThemeQuoteColor, #c8885a)', transition: 'width .3s' } }),
        ]),
        el('span', { textContent: `${sumRun.done} / ${sumRun.total}`, style: { fontSize: '0.8em', opacity: '0.75', flexShrink: '0' } }),
        btn(sumRun.stop ? '停下中…' : '停下', () => { sumRun.stop = true; again(); }, { padding: '4px 10px' }),
      ]));
    } else {
      const size = Math.min(batchOf(store) || SUM_BATCH, SUM_BATCH);
      box.append(row('每次带：', ...[4, 10, 20, 50].map((n) => chip(`${n} 张`, size === n, () => { store.ai.batch = n; saveStore(store); again(); }, sm))));
      box.append(row('露骨的词：', capsule(TAME_OPTS, tameMode(store), (k) => { pickTame(store, k); saveStore(store); again(); }, { size: '0.8em', pad: '3px 10px' })));
      box.append(el('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '-4px' } }, [linkText('⚙ 小兔的设定 ›', () => showOrgPreset(card, () => showSorter(card, 'write')))]));
      const label = what === 'sum' ? '写简介' : what === 'tease' ? '写悬念' : '写简介和悬念';
      const go = btn(todo.length ? `✨ 让小兔${label}（${todo.length} 张 · ${Math.ceil(todo.length / size)} 次请求）` : '这些卡都写好啦', () => {
        if (!ok) return toast('warning', Judge.missFor('sum'));
        if (!todo.length) return;
        runSum(store, todo, { what, src, ...rd }).then(() => {
          if (sumRun.fails) toast('warning', `有 ${sumRun.fails} 张没写成，下面可以再试`);
          else toast('success', '写好啦');
        });
      }, { textAlign: 'center', fontWeight: 'bold', padding: '9px', opacity: todo.length && ok ? '1' : '0.6' });
      go.classList.add('xfw-writego');
      box.append(go);
      // 上一轮没写成的：一张张再试（整批被拦时，往往只是其中一两张的问题）、改用简介写悬念
      if (sumRun.failed?.length) {
        const F = sumRun.failed.filter((av) => live.has(av));
        const viaSum = sumRun.what !== 'sum' && sumRun.src === 'card' ? F.filter((av) => S[av]) : [];
        const acts = [];
        if (F.length > 1 && sumRun.total > 1) acts.push(btn('一张张再试', () => runSum(store, F, { what: sumRun.what, src: sumRun.src, size: 1, book: sumRun.book, greet: sumRun.greet }), { padding: '5px 10px', fontSize: '0.85em' }));
        if (viaSum.length) acts.push(btn(`改用简介写悬念（${viaSum.length} 张）`, () => runSum(store, viaSum, { what: 'tease', src: 'sum' }), { padding: '5px 10px', fontSize: '0.85em' }));
        const notYet = F.filter((av) => !WK[av]);
        if (notYet.length) acts.push(btn(`这几张先跳过（${notYet.length} 张）`, () => {
          for (const av of notYet) WK[av] = { at: Date.now() };
          saveStore(store);
          again();
        }, { padding: '5px 10px', fontSize: '0.85em' }));
        if (sumRun.src === 'card' && sumRun.book === 'off') acts.push(btn('换整张卡再试', () => { store.ai.wRead = 'full'; saveStore(store); runSum(store, F, { what: sumRun.what, src: 'card', book: 'all', greet: true }); }, { padding: '5px 10px', fontSize: '0.85em' }));
        if (tameMode(store) !== 'cut' && sumRun.src === 'card') acts.push(btn('整句去掉再试', () => { store.ai.tame = 'cut'; saveStore(store); runSum(store, F, { what: sumRun.what, src: 'card', book: sumRun.book, greet: sumRun.greet }); }, { padding: '5px 10px', fontSize: '0.85em' }));
        box.append(el('div', { className: 'xfw-writefail', style: { display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.85em', padding: '8px 10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeQuoteColor, #c8885a)' } }, [
          el('b', { textContent: `上一轮有 ${F.length} 张没写成`, style: { color: 'var(--SmartThemeQuoteColor, #c8885a)' } }),
          sumRun.err ? el('div', { textContent: '· ' + sumRun.err, style: { opacity: '0.85', lineHeight: '1.5' } }) : null,
          el('div', { textContent: F.slice(0, 8).map((av) => chars()[charIndex(av)]?.name || av).join('、') + (F.length > 8 ? ` 等 ${F.length} 张` : ''), style: { opacity: '0.7', fontSize: '0.92em' } }),
          acts.length ? el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, acts) : null,
        ].filter(Boolean)));
      } else if (sumRun.err) box.append(el('div', { textContent: '上次没写完：' + sumRun.err, style: { fontSize: '0.85em', color: 'var(--warning, #c0563f)', lineHeight: '1.5' } }));
    }
    // 写好的悬念：最近写的排前面
    const done = all.filter((c) => T[c.avatar]).sort((a, b) => (T[b.avatar].at || 0) - (T[a.avatar].at || 0));
    if (!done.length) {
      box.append(bunSay(sumRun.on ? '小兔在写，写好的会一张张出现在这里…' : '写好的悬念会放在这里。', { padding: '8px 2px', opacity: '0.75' }));
      return;
    }
    box.append(sectionTitle(`写好的悬念（${done.length} 张）`));
    for (const c of done.slice(0, 40)) {
      const t = T[c.avatar];
      box.append(el('div', { className: 'xfw-tease xfw-boxrow', style: { flexDirection: 'column', alignItems: 'stretch', gap: '4px' } }, [
        el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
          el('b', { textContent: c.name, style: { flex: '1', minWidth: '0', fontSize: '0.88em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
          t.by === 'sum' ? el('span', { textContent: '看简介写的', style: { fontSize: '0.72em', opacity: '0.6', flexShrink: '0' } }) : null,
          sumRun.on ? null : linkText('重写', () => runSum(store, [c.avatar], { what: 'tease', src: t.by === 'sum' ? 'sum' : 'card', ...rd })),
        ].filter(Boolean)),
        el('div', { className: 'xfw-teasetext', textContent: fill(t.t, c.name), style: { fontSize: '0.92em', lineHeight: '1.7' } }),
        S[c.avatar] ? muted(fill(S[c.avatar], c.name), { fontSize: '0.75em', lineHeight: '1.5' }) : null,
      ].filter(Boolean)));
    }
    if (done.length > 40) box.append(muted(`还有 ${done.length - 40} 张没列出来`, { fontSize: '0.75em', textAlign: 'center' }));
  }

  function sortAi(card, box, store) {
    const again = () => showSorter(card, 'ai');
    aiPaint = () => {
      if (box.isConnected) again();
      else aiPaint = null;
    };
    const sc = store.scheme;
    const all = cardList();
    const sug = store.ai.sug;
    for (const av of Object.keys(sug)) if (charIndex(av) < 0) delete sug[av];
    // 副 API
    const ok = Judge.configuredFor('sort');
    box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em' } }, [
      el('span', { textContent: ok ? `✓ 用副 API：${String(Judge.apiFor('sort').model || '').trim()}` : Judge.useSmart('sort') ? '⚠ 小兔的副 API 还没填好' : '⚠ 还没设置副 API', style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
      linkText(ok ? '副 API 设置 ›' : '去设置 ›', () => Comp.apiSettings(card, () => showSorter(card, 'ai'))),
    ]));
    box.append(bunSay('小兔只看卡本身的内容，从你的标签方案里挑词；方案里没有的，会放进「新词建议」问你。', { marginTop: '-6px', fontSize: '0.8em', opacity: '0.8' }));
    box.lastChild.append(' ', linkText('看标签方案 ›', () => sorterFrom(card, 'zone', again)));
    // 以前贴的旧标签（不在方案里的）：在这里也能一口气撕掉
    const scIds = schemeIdSet(sc);
    const oldIds = [...new Set(all.flatMap((c) => cardTagIds(c.avatar)))].filter((id) => !scIds.has(id) && tagById(id));
    if (oldIds.length) {
      const nCards = all.filter((c) => cardTagIds(c.avatar).some((id) => oldIds.includes(id))).length;
      box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeBorderColor, #666)' } }, [
        el('span', { textContent: `${nCards} 张卡上还贴着 ${oldIds.length} 个旧标签（不在方案里的）`, style: { flex: '1', minWidth: '0', fontSize: '0.8em', opacity: '0.75' } }),
        btn('全部撕掉', async () => {
          if (!(await askConfirm(`撕掉全部 ${oldIds.length} 个旧标签？`, [`会从 ${nCards} 张卡上撕下来，方案里的标签不受影响。`, '撕之前会存快照，可以在「标签方案」里撤销。']))) return;
          snapshot(store, `清掉 ${oldIds.length} 个旧标签`, false);
          await dropTags(store, oldIds);
          toast('success', '旧标签撕光啦');
          again();
        }, { padding: '4px 10px', flexShrink: '0' }),
      ]));
    }
    // 范围
    const pools = {
      none: ['没贴新标签的', all.filter((c) => !hasScheme(store, c.avatar)).map((c) => c.avatar)],
      all: ['全部', all.map((c) => c.avatar)],
    };
    if (lastImported.length) pools.new = ['刚导入的', lastImported.filter((av) => charIndex(av) >= 0)];
    if (aiTarget.length) pools.one = [aiTarget.length === 1 ? chars()[charIndex(aiTarget[0])]?.name || '这张卡' : `选中的 ${aiTarget.length} 张`, aiTarget.filter((av) => charIndex(av) >= 0)];
    if (!pools[aiRange]) aiRange = 'none';
    const todo = pools[aiRange][1].filter((av) => !sug[av]);
    box.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
      el('span', { textContent: '给哪些卡分：', style: { fontSize: '0.85em', opacity: '0.75' } }),
      ...Object.entries(pools).map(([k, [label, list]]) => chip(`${label} ${list.length}`, aiRange === k, () => { aiRange = k; again(); }, { fontSize: '0.85em', padding: '4px 11px' })),
      pools.one && !aiRun.on ? chip('×', false, () => { aiTarget = []; if (aiRange === 'one') aiRange = 'none'; again(); }, { fontSize: '0.85em', padding: '4px 9px', opacity: '0.6' }) : null,
    ].filter(Boolean)));
    if (aiRun.on) {
      const pct = aiRun.total ? Math.round((aiRun.done / aiRun.total) * 100) : 0;
      box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        el('div', { style: { flex: '1', height: '8px', borderRadius: '999px', border: '1px solid var(--SmartThemeBorderColor, #666)', overflow: 'hidden' } }, [
          el('div', { style: { width: pct + '%', height: '100%', background: 'var(--SmartThemeQuoteColor, #c8885a)', transition: 'width .3s' } }),
        ]),
        el('span', { textContent: `${aiRun.done} / ${aiRun.total}`, style: { fontSize: '0.8em', opacity: '0.75', flexShrink: '0' } }),
        btn(aiRun.stop ? '停下中…' : '停下', () => { aiRun.stop = true; again(); }, { padding: '4px 10px' }),
      ]));
    } else {
      const size = batchOf(store) || todo.length || 1;
      const batches = Math.ceil(todo.length / size);
      box.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        el('span', { textContent: '每次带：', style: { fontSize: '0.85em', opacity: '0.75' } }),
        ...BATCH_OPTS.map((n) => chip(n ? `${n} 张` : '全部', batchOf(store) === n, () => { store.ai.batch = n; saveStore(store); again(); }, { fontSize: '0.85em', padding: '4px 11px' })),
      ]));
      box.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        el('span', { textContent: '世界书：', style: { fontSize: '0.85em', opacity: '0.75' } }),
        ...BOOK_OPTS.map(([k, label]) => chip(label, bookMode(store) === k, () => { store.ai.book = k; saveStore(store); again(); }, { fontSize: '0.85em', padding: '4px 11px' })),
      ]));
      box.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        el('span', { textContent: '露骨的词：', style: { fontSize: '0.85em', opacity: '0.75' } }),
        capsule(TAME_OPTS, tameMode(store), (k) => { pickTame(store, k); saveStore(store); again(); }, { size: '0.8em', pad: '3px 10px' }),
      ]));
      const W = withOf(store);
      box.append(el('div', { className: 'xfw-aiwith', style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        el('span', { textContent: '顺手写：', style: { fontSize: '0.85em', opacity: '0.75' } }),
        chip('简介', W.sum, () => { store.ai.with.sum = !W.sum; saveStore(store); again(); }, { fontSize: '0.85em', padding: '4px 11px' }),
        chip('悬念', W.tease, () => { store.ai.with.tease = !W.tease; saveStore(store); again(); }, { fontSize: '0.85em', padding: '4px 11px' }),
        el('span', { style: { flex: '1' } }),
        linkText('⚙ 小兔的设定 ›', () => showOrgPreset(card, () => showSorter(card, 'ai'))),
      ]));
      box.append(muted([
        '每张都读全文',
        bookMode(store) === 'thin' ? '设定太短的卡会顺便翻世界书' : bookMode(store) === 'all' ? '每张都翻世界书，更准但更长' : '',
        tameMode(store) === 'tame' ? '露骨的词换成 □ 再发，少被拦' : tameMode(store) === 'cut' ? '含露骨字词的句子、NSFW 小标题下的那段去掉再发' : '',
      ].filter(Boolean).join(' · '), { marginTop: '-6px', lineHeight: '1.5' }));
      box.append(btn(todo.length ? `✨ 让小兔开始分（${todo.length} 张 · ${batches} 次请求）` : '这些卡小兔都看过了', () => {
        if (!ok) return toast('warning', '先设置副 API，小兔才能帮忙');
        if (!todo.length) return;
        runAi(store, todo);
      }, { textAlign: 'center', fontWeight: 'bold', padding: '9px', opacity: todo.length && ok ? '1' : '0.6' }));
      if (aiRun.err) box.append(el('div', { textContent: `小兔停在第 ${aiRun.done} 张：${aiRun.err}`, style: { fontSize: '0.85em', color: 'var(--SmartThemeQuoteColor, #c8885a)' } }));
      const fails = aiRun.fails || [];
      if (fails.length) {
        const n = fails.reduce((x, f) => x + f.n, 0);
        const reasons = [...new Set(fails.map((f) => f.why))];
        box.append(el('div', { className: 'pm-aifails', style: { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.85em', padding: '8px 10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeQuoteColor, #c8885a)' } }, [
          el('b', { textContent: `上一轮有 ${n} 张小兔没分成（${fails.length} 次请求）`, style: { color: 'var(--SmartThemeQuoteColor, #c8885a)' } }),
          ...reasons.map((w) => el('div', { textContent: '· ' + w, style: { opacity: '0.85' } })),
          muted('改改上面的设置再点开始，小兔只补这几张。'),
        ]));
      }
    }

    // 建议列表
    const avs = Object.keys(sug).sort((a, b) => sug[b].t - sug[a].t);
    if (!avs.length) {
      box.append(bunSay(aiRun.on ? '小兔在看卡，分好的会一张张出现在这里…' : '小兔分好的卡会放在这里，你点头了才贴上去。', { padding: '8px 2px', opacity: '0.75' }));
      return;
    }
    box.append(sectionTitle(`小兔的建议（${avs.length} 张）`));
    const mode = store.ai.mode === 'add' ? 'add' : 'replace';
    box.append(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } }, [
      el('span', { textContent: '应用时：', style: { fontSize: '0.85em', opacity: '0.75' } }),
      chip('覆盖', mode === 'replace', () => { store.ai.mode = 'replace'; saveStore(store); again(); }, { fontSize: '0.85em', padding: '4px 11px' }),
      chip('只补充', mode === 'add', () => { store.ai.mode = 'add'; saveStore(store); again(); }, { fontSize: '0.85em', padding: '4px 11px' }),
      el('span', { textContent: mode === 'replace' ? '换成小兔给的' : '留着已贴的，只加新的', style: { fontSize: '0.75em', opacity: '0.6' } }),
    ]));
    // 新词建议：点一下加进方案（同一个词在别的卡上也就能用了）
    const newWords = new Map();
    for (const av of avs) {
      for (const x of sug[av].neu) {
        if (findEntry(sc, x.n)) continue;
        const k = x.n.toLowerCase();
        if (!newWords.has(k)) newWords.set(k, { n: x.n, g: x.g, cnt: 0 });
        newWords.get(k).cnt++;
      }
    }
    const approve = (w) => {
      const g = sc.groups.find((gg) => gg.id === w.g) || sc.groups[sc.groups.length - 1];
      addToScheme(store, g, w.n, null);
      toast('success', `「${w.n}」加进了「${g.name}」`);
      again();
    };
    if (newWords.size) {
      box.append(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeBorderColor, #666)' } }, [
        el('div', { textContent: '新词建议 · 点一下加进方案，加了才会贴', style: { fontSize: '0.8em', opacity: '0.7' } }),
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [...newWords.values()].map((w) => {
          const g = sc.groups.find((gg) => gg.id === w.g);
          return chip(`＋${w.n}${w.cnt > 1 ? ' ×' + w.cnt : ''} · ${g?.name || '?'}`, false, () => approve(w), { fontSize: '0.85em', padding: '4px 11px', borderStyle: 'dashed', borderColor: g?.color || undefined });
        })),
      ]));
    }
    box.append(btn(`全部应用（${avs.length} 张）`, async () => {
      const lines = [mode === 'replace' ? '每张卡上方案里的标签会换成小兔给的（旧标签不动）。' : '每张卡留着已经贴的，加上小兔给的。', '应用前会存快照，可以在「标签方案」里撤销。'];
      if (!(await askConfirm(`把 ${avs.length} 张卡的建议都贴上？`, lines))) return;
      snapshot(store, `小兔分类贴了 ${avs.length} 张卡`, false);
      for (const av of avs) await applySug(store, av, mode);
      toast('success', `贴好啦：${avs.length} 张`);
      again();
    }, { textAlign: 'center' }));
    for (const av of avs) {
      const c = chars()[charIndex(av)];
      const sg = sug[av];
      const now = shownTagsOf(store, av);
      const ents = sugWords(store, sg);
      const pending = sg.neu.filter((x) => !findEntry(sc, x.n));
      box.append(el('div', {
        className: 'pm-aisug',
        style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px', borderRadius: '12px', border: '1px solid var(--SmartThemeBorderColor, #555)' },
      }, [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
          img(thumbUrl('avatar', av), '38px'),
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('b', { textContent: c?.name || av, onclick: () => showProfile(card, av, again), style: { cursor: 'pointer' } }),
            sg.why ? muted(sg.why) : null,
          ]),
          chip('跳过', false, () => { delete sug[av]; dropTarget(av); saveStore(store); again(); }),
          chip('应用', true, async () => {
            await applySug(store, av, mode);
            toast('success', `贴好啦：${c?.name || ''}`);
            again();
          }),
        ]),
        el('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.85em' } }, [
          el('span', { textContent: '现在', style: { opacity: '0.55', fontSize: '0.85em', marginRight: '2px' } }),
          ...(now.length ? now.map((e) => colorTag(e.it.n, e.g.color)) : [el('span', { textContent: '没贴', style: { opacity: '0.45', fontSize: '0.85em' } })]),
        ]),
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
          el('span', { textContent: '建议', style: { opacity: '0.55', fontSize: '0.75em' } }),
          ...ents.map((e) => {
            const on = !sg.off.includes(e.it.n);
            return sChip(on ? `${e.it.n} ×` : e.it.n, on, e.g.color, () => {
              sg.off = on ? [...sg.off, e.it.n] : sg.off.filter((x) => x !== e.it.n);
              saveStore(store);
              again();
            }, { padding: '3px 10px', ...(on ? {} : { opacity: '0.5', textDecoration: 'line-through' }) });
          }),
          ...pending.map((x) => chip(`＋${x.n}`, false, () => approve({ n: x.n, g: x.g }), { fontSize: '0.85em', padding: '3px 10px', borderStyle: 'dashed', opacity: '0.75' })),
          !ents.length && !pending.length ? el('span', { textContent: '小兔没挑出标签', style: { opacity: '0.5', fontSize: '0.8em' } }) : null,
          chip(sugOpen.has(av) ? '收起' : '✏️ 改标签', sugOpen.has(av), () => {
            if (sugOpen.has(av)) sugOpen.delete(av);
            else sugOpen.add(av);
            again();
          }, { fontSize: '0.85em', padding: '3px 10px', borderStyle: 'dashed' }),
        ].filter(Boolean)),
        ...(sg.unsure || []).map((u) => {
          const g = sc.groups.find((gg) => gg.id === u.g);
          return el('div', { className: 'pm-aiunsure', style: { display: 'flex', gap: '6px', alignItems: 'baseline', fontSize: '0.8em' } }, [
            el('span', { textContent: `❓ ${g?.name || u.gn || '?'}`, style: { flexShrink: '0', fontWeight: 'bold', color: g?.color || 'inherit' } }),
            el('span', { textContent: u.why, style: { opacity: '0.75' } }),
          ]);
        }),
        sugOpen.has(av) ? el('div', { style: { padding: '8px 10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeBorderColor, #666)' } }, [sugPicker(store, sg, again)]) : null,
      ]));
    }
  }
  // 改 AI 的建议：和贴标签一样按组点，只是改的是这张卡的「建议」，点「应用」时才真的贴上
  const sugOpen = new Set();
  function sugPicker(store, sg, refresh) {
    const sc = store.scheme;
    const onNames = () => sugWords(store, sg).map((e) => e.it.n).filter((n) => !sg.off.includes(n));
    const has = (it) => onNames().some((n) => sameName(n, it.n));
    const flip = (it) => {
      if (has(it)) sg.off = [...sg.off, it.n];
      else {
        sg.off = sg.off.filter((x) => !sameName(x, it.n));
        if (!sugWords(store, sg).some((e) => sameName(e.it.n, it.n))) sg.tags.push(it.n);
      }
      saveStore(store);
      refresh();
    };
    const add = (g, parent) => async (name) => {
      const e = addToScheme(store, g, name, parent);
      if (!e) return;
      if (!has(e.it)) flip(e.it);
      else refresh();
    };
    const line = (kids) => el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, kids);
    const wrap = el('div', { className: 'pm-tagpicker', style: { display: 'flex', flexDirection: 'column', gap: '4px' } });
    wrap.append(el('div', { textContent: '点一下加上 / 去掉；点上面的「应用」才会真的贴上', style: { fontSize: '0.78em', opacity: '0.6' } }));
    const on = onNames();
    for (const g of sc.groups) {
      const key = 'g:' + g.id;
      const mine = schemeEntries(sc).filter((e) => e.g === g && on.some((n) => sameName(n, e.it.n)));
      const head = foldHead(key, g, mine.map((e) => colorTag(e.it.n, g.color, true)), refresh);
      if (!pickerOpen.has(key)) {
        wrap.append(el('div', { className: 'pm-taggroup' }, [head]));
        continue;
      }
      const body = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '2px 0 4px 15px' } });
      if (g.nest) {
        for (const it of g.items) {
          body.append(line([
            sChip(it.n, has(it), g.color, () => flip(it), { fontWeight: 'bold' }),
            el('span', { textContent: '›', style: { opacity: '0.35' } }),
            ...(it.kids || []).map((k) => sChip(k.n, has(k), g.color, () => flip(k))),
            addChip('＋', add(g, it)),
          ]));
        }
        body.append(line([addChip('＋ 大类', add(g, null))]));
      } else {
        body.append(line([...g.items.map((it) => sChip(it.n, has(it), g.color, () => flip(it))), addChip('＋', add(g, null))]));
      }
      wrap.append(el('div', { className: 'pm-taggroup' }, [head, body]));
    }
    return wrap;
  }

  function sortVersions(card, box, store) {
    const sugg = versionSuggestions(store);
    box.append(bunSay(`小兔发现 ${sugg.length} 组名字很像的卡`, { fontSize: '0.9em' }));
    box.append(muted('收进一个版本夹，列表里会叠成一行，点开再选。不会改卡的内容。', { marginTop: '-6px' }));
    for (const s of sugg) {
      const nameInput = el('input', { className: 'text_pole', value: s.name, style: { flex: '1', minWidth: '0', margin: '0' } });
      box.append(
        el('div', { style: { border: '1px solid var(--SmartThemeBorderColor, #555)', borderRadius: '10px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
          el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, s.list.map((c) =>
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.85em' } }, [img(thumbUrl('avatar', c.avatar), '26px'), el('span', { textContent: c.name })]))),
          el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
            el('span', { textContent: '夹子名', style: { fontSize: '0.8em', opacity: '0.7', flexShrink: '0' } }),
            nameInput,
          ]),
          el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } }, [
            btn('不是同一张', () => {
              store.ignored.push(s.base);
              saveStore(store);
              showSorter(card, 'ver');
            }),
            btn('收进一个夹子', () => {
              store.groups.push({ id: uuid(), name: nameInput.value.trim() || s.name, members: s.list.map((c) => c.avatar) });
              saveStore(store);
              toast('success', `已收进「${nameInput.value.trim() || s.name}」`);
              showSorter(card, 'ver');
            }, { fontWeight: 'bold' }),
          ]),
        ]),
      );
    }
    if (store.groups.length) {
      box.append(sectionTitle(`已有的版本夹（${store.groups.length}）`));
      for (const g of store.groups) {
        const names = g.members.map((a) => chars().find((c) => c.avatar === a)?.name).filter(Boolean);
        box.append(
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 2px', borderBottom: '1px solid var(--SmartThemeBorderColor, #444)' } }, [
            el('span', { textContent: '📁' }),
            el('div', { style: { flex: '1', minWidth: '0' } }, [el('b', { textContent: g.name }), muted(names.join('、'))]),
            chip('拆开', false, () => {
              store.groups = store.groups.filter((x) => x !== g);
              saveStore(store);
              showSorter(card, 'ver');
            }),
          ]),
        );
      }
    }
    if (store.ignored.length) {
      box.append(chip(`恢复被我标成「不是同一张」的 ${store.ignored.length} 组`, false, () => {
        store.ignored = [];
        saveStore(store);
        showSorter(card, 'ver');
      }, { alignSelf: 'flex-start' }));
    }
  }

  // 标签方案：每组的词、颜色、备注都能改；下面是旧标签（不在方案里的），可以并进方案或者清掉
  let schemeEdit = null; // 正在改的那个词 / 旧标签
  function schemeSettings(card, box, store) {
    const sc = store.scheme;
    const counts = tagCounts();
    const cnt = (it) => entryIds(it).length ? charAvatars().filter((av) => hasItem(av, it)).length : 0;
    const again = () => showSorter(card, 'zone');
    box.append(muted('点一个词可以改名、删掉，「＋」加新词。没贴到卡上的词，不会在酒馆里多出空标签。'));
    if (store.snap) {
      box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeQuoteColor, #c8885a)' } }, [
        el('div', { style: { flex: '1', minWidth: '0', fontSize: '0.85em' } }, [
          el('div', { textContent: `上一次改动：${store.snap.what}` }),
          muted((() => {
            const d = new Date(store.snap.t);
            return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          })()),
        ]),
        btn('撤销', async () => {
          if (!(await askConfirm('撤销上一次改动？', [`「${store.snap.what}」时撕掉的标签会贴回去，删掉的标签会加回来。`, '之后新贴的标签不受影响。']))) return;
          await undoSnap(store);
          toast('success', '撤销好啦');
          again();
        }),
      ]));
    }
    // 编辑一个词：改名 / 删掉
    const editor = (e) => {
      const input = el('input', { className: 'text_pole', value: e.it.n, style: { flex: '1', minWidth: '0', margin: '0' } });
      const n = cnt(e.it);
      const save = async () => {
        const v = input.value.trim();
        if (!v || v === e.it.n) return;
        const dup = findEntry(sc, v);
        if (dup && dup.it !== e.it) return toast('warning', `方案里已经有「${v}」了`);
        const t = e.it.id ? tagById(e.it.id) : null;
        const other = tagByName(v);
        if (other && other !== t) {
          // 酒馆里有同名的旧标签：并进来
          const on = (counts.get(other.id) || 0);
          if (!(await askConfirm(`酒馆里已经有「${other.name}」了`, [`它贴在 ${on} 张卡上。要把它并进「${e.it.n}」、一起改叫「${other.name}」吗？`, '并之前会存快照，可以撤销。']))) return;
          snapshot(store, `把「${e.it.n}」并进「${other.name}」`, true);
          const oldId = e.it.id;
          e.it.id = other.id;
          e.it.n = other.name;
          paintTag(other, e.g);
          if (oldId) await mergeOld(store, oldId, e);
          saveStore(store);
          schemeEdit = null;
          toast('success', `已并成「${other.name}」`);
          return again();
        }
        if (t) {
          t.name = v;
          ctx().saveSettingsDebounced?.();
          refreshCharList();
        }
        e.it.n = v;
        saveStore(store);
        schemeEdit = null;
        toast('success', `已改名：${v}`);
        again();
      };
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') save(); });
      const del = async () => {
        const kids = (e.it.kids || []).length;
        if (n || kids) {
          const lines = [n ? `${n} 张卡贴着它${kids ? '（连同小类）' : ''}，会一起撕下来。` : '', kids ? `它下面的 ${kids} 个小类也会一起删掉。` : '', '删之前会存快照，可以撤销。'];
          if (!(await askConfirm(`删掉「${e.it.n}」？`, lines))) return;
          snapshot(store, `删掉「${e.it.n}」`, true);
        }
        for (const id of entryIds(e.it)) deleteTagEverywhere(id);
        const list = e.parent ? e.parent.kids : e.g.items;
        list.splice(list.indexOf(e.it), 1);
        saveStore(store);
        schemeEdit = null;
        again();
      };
      // 撕光：词留着，只把它从所有卡上撕下来（比如同名的旧标签被收编了，但以前贴得不准）
      const strip = async () => {
        if (!(await askConfirm(`把「${e.it.n}」从 ${n} 张卡上撕下来？`, ['这个词还留在方案里，以后可以重新贴。', '撕之前会存快照，可以撤销。']))) return;
        snapshot(store, `把「${e.it.n}」从卡上撕光`, false);
        const ids = entryIds(e.it);
        const map = tagMap();
        for (const av of charAvatars()) if (map[av]) map[av] = map[av].filter((id) => !ids.includes(id));
        ctx().saveSettingsDebounced?.();
        await refreshCharList();
        toast('success', `「${e.it.n}」撕光了`);
        again();
      };
      return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px', borderRadius: '10px', border: '1px solid var(--SmartThemeBorderColor, #555)' } }, [
        el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
          input,
          el('span', { textContent: `${n} 张`, style: { fontSize: '0.8em', opacity: '0.7', flexShrink: '0' } }),
          chip('×', false, () => { schemeEdit = null; again(); }, { padding: '4px 8px' }),
        ]),
        el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } }, [
          btn('改名', save, { padding: '4px 10px' }),
          n ? btn('从卡上撕光', strip, { padding: '4px 10px' }) : null,
          btn('删掉这个词', del, { padding: '4px 10px' }),
        ].filter(Boolean)),
      ]);
    };
    const pick = (it) => () => {
      schemeEdit = schemeEdit === it ? null : it;
      again();
    };
    const add = (g, parent) => async (name) => {
      if (findEntry(sc, name)) return toast('warning', `方案里已经有「${name.trim()}」了`);
      addToScheme(store, g, name, parent);
      again();
    };
    const line = (kids) => el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, kids);
    for (const g of sc.groups) {
      const color = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(g.color || '') ? g.color : '#888888', style: { width: '30px', height: '24px', padding: '0', border: 'none', background: 'none', flexShrink: '0', cursor: 'pointer' } });
      color.addEventListener('change', () => {
        g.color = color.value;
        for (const e of schemeEntries(sc)) if (e.g === g && e.it.id) paintTag(tagById(e.it.id), g);
        ctx().saveSettingsDebounced?.();
        refreshCharList();
        saveStore(store);
        again();
      });
      const name = el('input', { className: 'text_pole', value: g.name, style: { flex: '1', minWidth: '0', margin: '0', fontWeight: 'bold' } });
      name.addEventListener('change', () => {
        const v = name.value.trim();
        if (!v) return void (name.value = g.name);
        g.name = v;
        saveStore(store);
      });
      const note = el('input', { className: 'text_pole', value: g.note || '', placeholder: '这一组的小备注（可以不填）', style: { width: '100%', boxSizing: 'border-box', margin: '0', fontSize: '0.85em' } });
      note.addEventListener('change', () => {
        g.note = note.value.trim();
        saveStore(store);
      });
      const delGroup = linkText('删掉这组', async () => {
        const ids = schemeEntries(sc).filter((e) => e.g === g).flatMap((e) => (e.it.id ? [e.it.id] : []));
        const n = charAvatars().filter((av) => cardTagIds(av).some((id) => ids.includes(id))).length;
        if (!(await askConfirm(`删掉「${g.name}」这一组？`, [n ? `${n} 张卡贴着这组的词，会一起撕下来。` : '这组的词还没贴到卡上。', '删之前会存快照，可以撤销。']))) return;
        snapshot(store, `删掉「${g.name}」这一组`, true);
        for (const id of ids) deleteTagEverywhere(id);
        sc.groups.splice(sc.groups.indexOf(g), 1);
        saveStore(store);
        again();
      });
      const kids = [el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [color, name, delGroup]), note];
      let editing = null;
      if (g.nest) {
        for (const it of g.items) {
          kids.push(line([
            sChip(`${it.n} ${cnt(it)}`, schemeEdit === it, g.color, pick(it), { fontWeight: 'bold' }),
            el('span', { textContent: '›', style: { opacity: '0.35' } }),
            ...(it.kids || []).map((k) => sChip(`${k.n} ${cnt(k)}`, schemeEdit === k, g.color, pick(k))),
            addChip('＋', add(g, it)),
          ]));
          if (schemeEdit === it) editing = { g, it, parent: null };
          for (const k of it.kids || []) if (schemeEdit === k) editing = { g, it: k, parent: it };
        }
        kids.push(line([addChip('＋ 大类', add(g, null))]));
      } else {
        kids.push(line([...g.items.map((it) => sChip(`${it.n} ${cnt(it)}`, schemeEdit === it, g.color, pick(it))), addChip('＋', add(g, null))]));
        for (const it of g.items) if (schemeEdit === it) editing = { g, it, parent: null };
      }
      if (editing) kids.push(editor(editing));
      box.append(el('div', {
        className: 'pm-scheme-group',
        style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', borderRadius: '12px', border: `1px solid ${g.color || 'var(--SmartThemeBorderColor, #555)'}` },
      }, kids));
    }
    // 加一组
    box.append(line([addChip('＋ 加一组', async (name) => {
      sc.groups.push({ id: uuid(), name: name.trim(), color: '#7a6fb8', note: '', items: [] });
      saveStore(store);
      again();
    })]));

    // 旧标签：贴在卡上、但不在方案里的
    const scIds = schemeIdSet(sc);
    const oldIds = [...new Set([...counts.keys(), ...store.zones])].filter((id) => !scIds.has(id) && tagById(id))
      .sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0));
    box.append(sectionTitle(`🗂 旧标签（${oldIds.length}）`));
    if (!oldIds.length) {
      box.append(bunSay('没有旧标签了，干干净净～', { opacity: '0.75' }));
      return;
    }
    box.append(muted('不在方案里的标签。点一个可以并进方案里的词，或者清掉；清之前都会存快照，能撤销。', { marginTop: '-6px' }));
    const oldEdit = oldIds.find((id) => schemeEdit === 'old:' + id);
    box.append(line(oldIds.map((id) => chip(`${tagById(id).name} ${counts.get(id) || 0}`, schemeEdit === 'old:' + id, () => {
      schemeEdit = schemeEdit === 'old:' + id ? null : 'old:' + id;
      again();
    }, { fontSize: '0.85em', padding: '4px 11px', borderStyle: 'dashed' }))));
    if (oldEdit) {
      const t = tagById(oldEdit);
      const sel = el('select', { className: 'text_pole', style: { flex: '1', minWidth: '0', margin: '0' } });
      sel.append(el('option', { value: '', textContent: '并进…' }));
      const ents = schemeEntries(sc);
      for (const g of sc.groups) {
        const og = el('optgroup', { label: g.name });
        ents.forEach((e, i) => { if (e.g === g) og.append(el('option', { value: 'm' + i, textContent: (e.parent ? `${e.parent.n} › ` : '') + e.it.n })); });
        og.append(el('option', { value: 'a:' + sc.groups.indexOf(g), textContent: `＋ 作为新词放进「${g.name}」` }));
        sel.append(og);
      }
      box.append(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', padding: '8px', borderRadius: '10px', border: '1px solid var(--SmartThemeBorderColor, #555)' } }, [
        sel,
        btn('好', async () => {
          const v = sel.value;
          if (!v) return toast('info', '先选一个要并进去的词');
          snapshot(store, `把旧标签「${t.name}」并进方案`, true);
          if (v.startsWith('a:')) {
            const g = sc.groups[Number(v.slice(2))];
            const it = g.nest ? { n: t.name, id: t.id, kids: [] } : { n: t.name, id: t.id };
            if (findEntry(sc, t.name)) return toast('warning', `方案里已经有「${t.name}」了，选「并进」它就好`);
            g.items.push(it);
            paintTag(t, g);
            ctx().saveSettingsDebounced?.();
            saveStore(store);
            toast('success', `「${t.name}」放进了「${g.name}」`);
          } else {
            const e = ents[Number(v.slice(1))];
            const n = await mergeOld(store, oldEdit, e);
            toast('success', `${n} 张卡改贴「${e.it.n}」`);
          }
          schemeEdit = null;
          again();
        }, { padding: '4px 10px' }),
        btn('清掉', async () => {
          if (!(await askConfirm(`清掉旧标签「${t.name}」？`, [`会从 ${counts.get(oldEdit) || 0} 张卡上撕下来，可以撤销。`]))) return;
          snapshot(store, `清掉旧标签「${t.name}」`, false);
          await dropTags(store, [oldEdit]);
          schemeEdit = null;
          again();
        }, { padding: '4px 10px' }),
      ]));
    }
    box.append(btn(`全部清掉（${oldIds.length} 个）`, async () => {
      const n = charAvatars().filter((av) => cardTagIds(av).some((id) => oldIds.includes(id))).length;
      if (!(await askConfirm(`清掉全部 ${oldIds.length} 个旧标签？`, [`会从 ${n} 张卡上撕下来，方案里的标签不受影响。`, '清之前会存快照，可以撤销。']))) return;
      snapshot(store, `清掉 ${oldIds.length} 个旧标签`, false);
      await dropTags(store, oldIds);
      toast('success', '旧标签清掉啦');
      again();
    }, { alignSelf: 'flex-start' }));
  }

  let renamedHandler = null;
  const renamedType = () => {
    const c = ctx();
    return c.eventTypes?.CHARACTER_RENAMED || c.event_types?.CHARACTER_RENAMED || 'character_renamed';
  };
  function init() {
    try {
      renamedHandler = (oldAv, newAv) => onCharacterRenamed(oldAv, newAv);
      ctx().eventSource?.on(renamedType(), renamedHandler);
    } catch (e) { /* 听不到改名事件也没关系 */ }
  }
  function dispose() {
    try {
      const es = ctx().eventSource;
      if (renamedHandler) (es?.removeListener || es?.off)?.call(es, renamedType(), renamedHandler);
    } catch (e) { /* 忽略 */ }
  }

  // ==========================================================
  //  玩后感：角色卡、每条存档各写一篇；星星可以不打，心情可以多选
  //  store.rv = { c: { 头像: { stars, auto, text, moods, at, up } }, s: { 头像: { 存档名: { stars, text, moods, at, up, n, t, model, preset } } }, my: [自己加的心情] }
  //  卡的分：自己打的（auto 关着时），或者按存档的平均分（可以有半颗星）
  // ==========================================================
  const rvOf = (store) => {
    const r = store.rv && typeof store.rv === 'object' ? store.rv : (store.rv = {});
    if (!r.c || typeof r.c !== 'object') r.c = {};
    if (!r.s || typeof r.s !== 'object') r.s = {};
    if (!Array.isArray(r.my)) r.my = [];
    return r;
  };
  const cardRv = (store, av) => rvOf(store).c[av] || null;
  const saveRv = (store, av, id) => rvOf(store).s[av]?.[id] || null;
  const rvBus = new Set(); // 玩后感改了，档案里几块一起刷新
  const rvChanged = () => { for (const f of [...rvBus]) if (f() === false) rvBus.delete(f); };
  function saveAvg(store, av) {
    const xs = Object.values(rvOf(store).s[av] || {}).map((r) => Number(r.stars) || 0).filter((x) => x > 0);
    if (!xs.length) return { v: 0, n: 0 };
    return { v: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 2) / 2, n: xs.length };
  }
  // 卡现在显示的分
  function cardScore(store, av) {
    const r = cardRv(store, av);
    const avg = saveAvg(store, av);
    if (r && !r.auto && r.stars) return { v: r.stars, auto: false, avg };
    return { v: avg.v, auto: true, avg };
  }
  const isEmptyRv = (r) => !r || (!r.stars && !String(r.text || '').trim() && !(r.moods || []).length && !r.auto);
  function putRv(store, kind, av, id, data) {
    const R = rvOf(store);
    if (kind === 'card') {
      if (isEmptyRv(data)) delete R.c[av];
      else R.c[av] = data;
    } else {
      R.s[av] = R.s[av] || {};
      if (isEmptyRv(data)) delete R.s[av][id];
      else R.s[av][id] = data;
      if (!Object.keys(R.s[av]).length) delete R.s[av];
    }
    saveStore(store);
    rvChanged();
  }

  // 写玩后感：星星（再点一次 = 不打分）、心情、正文；卡还可以选「按存档平均」
  function reviewEditor(store, { kind, av, id, title, s, done }) {
    const old = kind === 'card' ? cardRv(store, av) : saveRv(store, av, id);
    const d = { stars: 0, text: '', moods: [], ...(old || {}) };
    d.moods = [...(d.moods || [])];
    if (kind === 'card') d.auto = old ? !!old.auto : saveAvg(store, av).n > 0; // 新写的卡：存档打过分就默认按平均
    const wrap = el('div', { className: 'xfw-rvedit', onclick: (ev) => ev.stopPropagation(), style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', borderRadius: '10px', border: '1px dashed var(--SmartThemeQuoteColor, #c8885a)', marginTop: '4px' } });
    const paintAll = () => {
      wrap.innerHTML = '';
      wrap.append(el('div', { textContent: `写玩后感 · ${title}`, style: { fontSize: '0.8em', opacity: '0.7' } }));
      // 星星
      const avg = kind === 'card' ? saveAvg(store, av) : null;
      const useAvg = kind === 'card' && !!d.auto;
      if (kind === 'card') {
        wrap.append(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
          chip('自己打分', !useAvg, () => { d.auto = false; paintAll(); }, { fontSize: '0.8em' }),
          chip(avg.n ? `按存档平均 ${starNum(avg.v)}★（${avg.n} 条）` : '按存档平均（还没有）', useAvg, () => { d.auto = true; paintAll(); }, { fontSize: '0.8em' }),
        ]));
      }
      if (useAvg) {
        wrap.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [starsEl(avg.v, { size: '1.5em' }), muted(avg.n ? `${starNum(avg.v)} 星，跟着存档的分变` : '存档还没打分，先空着', { fontSize: '0.78em' })]));
      } else {
        wrap.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          starsEl(d.stars, { size: '1.6em', pick: (v) => { d.stars = v; paintAll(); } }),
          muted(d.stars ? `${d.stars} 星` : '不打分也能存', { fontSize: '0.78em' }),
        ]));
      }
      // 心情
      const R = rvOf(store);
      const moodRow = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } });
      const toggle = (k) => {
        const i = d.moods.indexOf(k);
        if (i >= 0) d.moods.splice(i, 1);
        else d.moods.push(k);
        paintAll();
      };
      for (const m of MOODS) moodRow.append(moodTag(m.id, d.moods.includes(m.id), () => toggle(m.id)));
      for (const w of [...new Set([...R.my, ...d.moods.filter((k) => k.startsWith('my:')).map((k) => k.slice(3))])]) moodRow.append(moodTag('my:' + w, d.moods.includes('my:' + w), () => toggle('my:' + w)));
      const addIn = el('input', { className: 'text_pole', placeholder: '+ 自己加', style: { width: '84px', margin: '0', padding: '2px 8px', fontSize: '0.8em', boxSizing: 'border-box' } });
      const add = () => {
        const w = addIn.value.trim().slice(0, 6);
        addIn.value = '';
        if (!w) return;
        if (!R.my.includes(w)) R.my.push(w);
        if (!d.moods.includes('my:' + w)) d.moods.push('my:' + w);
        paintAll();
      };
      addIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } });
      addIn.addEventListener('change', add);
      moodRow.append(addIn);
      wrap.append(el('div', { textContent: '心情', style: { fontSize: '0.78em', opacity: '0.65' } }), moodRow);
      // 正文
      const ta = el('textarea', { className: 'text_pole', rows: 4, value: d.text || '', placeholder: '想说什么都可以写，空着也能存…', style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.6' } });
      ta.addEventListener('input', () => { d.text = ta.value; });
      wrap.append(ta);
      if (kind === 'save') {
        const info = old ? [fmtDay(old.at), old.n ? `${old.n} 楼` : '', old.model, old.preset] : ['今天', s?.n ? `${s.n} 楼` : '', nowModelPreset().model, nowModelPreset().preset];
        wrap.append(muted('小兔记下：' + info.filter(Boolean).join(' · '), { fontSize: '0.75em' }));
      }
      wrap.append(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        smallBtn('保存', () => {
          if (addIn.value.trim()) add();
          const now = Date.now();
          const data = { stars: useAvg ? 0 : d.stars || 0, text: String(ta.value || '').trim().slice(0, 4000), moods: d.moods, at: old?.at || now, up: now };
          if (kind === 'card') data.auto = !!useAvg;
          else Object.assign(data, { t: title, n: old?.n || s?.n || 0, model: old ? old.model || '' : nowModelPreset().model, preset: old ? old.preset || '' : nowModelPreset().preset });
          putRv(store, kind, av, id, data);
          toast('success', '小兔帮你收进手账啦');
          done();
        }, { fontWeight: 'bold' }),
        smallBtn('取消', () => done()),
        old ? el('span', { style: { flex: '1' } }) : null,
        old ? smallBtn('删掉这篇', async () => {
          if (!(await askConfirm('删掉这篇玩后感？', ['星星、心情和写的字会一起删掉。', '<b>删了就找不回来了。</b>']))) return;
          putRv(store, kind, av, id, null);
          toast('success', '删掉了');
          done();
        }, { opacity: '0.7' }) : null,
      ].filter(Boolean)));
    };
    paintAll();
    return wrap;
  }
  const fmtDay = (t) => {
    if (!t) return '';
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  // 一篇玩后感的样子（档案里、手账里都用）
  function reviewBody(r, { clamp = 0, moodsOn = true } = {}) {
    const kids = [];
    if (moodsOn && (r.moods || []).length) kids.push(el('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap' } }, r.moods.map((k) => moodTag(k, true, null, { fontSize: '0.75em', padding: '1px 8px' }))));
    if (String(r.text || '').trim()) {
      kids.push(el('div', {
        className: 'xfw-rvtext', textContent: r.text,
        style: { whiteSpace: 'pre-wrap', lineHeight: '1.7', fontSize: '0.92em', wordBreak: 'break-word',
          ...(clamp ? { overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: String(clamp), WebkitBoxOrient: 'vertical' } : {}) },
      }));
    }
    return kids;
  }

  // 档案里的「玩后感」：上面是卡的分和玩后感，下面是每条存档的
  function reviewSection(card, avatar) {
    const wrap = el('div', { className: 'xfw-reviews', style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
    const c = chars()[charIndex(avatar)];
    let editing = null; // 'card' 或存档名
    let openId = null;
    const paint = () => {
      if (!wrap.isConnected && wrap.childNodes.length) return false;
      const store = loadStore();
      const sc = cardScore(store, avatar);
      const cr = cardRv(store, avatar);
      wrap.innerHTML = '';
      const head = secHead('玩后感', null, editing === 'card' ? null : linkText(cr ? '改一改' : '写一篇', () => { editing = 'card'; paint(); }));
      if (sc.v) head.querySelector('span').after(starsEl(sc.v, { size: '1.1em' }), el('small', { textContent: `${starNum(sc.v)}${sc.auto ? ' · 存档平均' : ''}` }));
      wrap.append(head);
      if (editing === 'card') {
        wrap.append(reviewEditor(store, { kind: 'card', av: avatar, title: c?.name || '这张卡', done: () => { editing = null; paint(); } }));
      } else if (cr && (String(cr.text || '').trim() || (cr.moods || []).length)) {
        wrap.append(el('div', { className: 'xfw-rvcard', style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', borderRadius: '10px', background: 'var(--xfw-soft, rgba(127,127,127,0.06))', border: '1px solid var(--SmartThemeBorderColor, #555)' } }, [
          ...reviewBody(cr),
          muted(`写于 ${fmtDay(cr.at)}${cr.up && fmtDay(cr.up) !== fmtDay(cr.at) ? ` · 改于 ${fmtDay(cr.up)}` : ''}`, { fontSize: '0.72em' }),
        ]));
      }
      // 存档的评价
      const list = Object.entries(rvOf(store).s[avatar] || {}).map(([id, r]) => ({ id, r })).sort((a, b) => (b.r.up || b.r.at || 0) - (a.r.up || a.r.at || 0));
      if (list.length) {
        wrap.append(el('div', { textContent: `存档的评价 · ${list.length}`, style: { fontSize: '0.78em', opacity: '0.6', marginTop: '2px' } }));
        for (const { id, r } of list) {
          const title = metaOf(store, avatar, id).n || r.t || id;
          const isOpen = openId === id;
          const row = el('div', {
            className: 'xfw-rvsave',
            onclick: () => { openId = isOpen ? null : id; editing = null; paint(); },
            style: { display: 'flex', flexDirection: 'column', gap: '5px', padding: '8px 10px', borderRadius: '10px', cursor: 'pointer', border: '1px solid var(--SmartThemeBorderColor, #555)' },
          }, [
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
              el('b', { textContent: title, style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.9em' } }),
              r.stars ? starsEl(r.stars, { size: '0.85em' }) : muted('没打分', { fontSize: '0.72em' }),
            ]),
            ...reviewBody(r, { clamp: isOpen ? 0 : 2 }),
            isOpen ? muted([fmtDay(r.at), r.n ? `${r.n} 楼` : '', r.model, r.preset].filter(Boolean).join(' · '), { fontSize: '0.72em' }) : null,
          ].filter(Boolean));
          if (isOpen) {
            if (editing === id) row.append(reviewEditor(store, { kind: 'save', av: avatar, id, title, done: () => { editing = null; paint(); } }));
            else row.append(el('div', { style: { display: 'flex', gap: '6px' } }, [smallBtn('✏️ 改', () => { editing = id; paint(); })]));
          }
          wrap.append(row);
        }
      } else if (!cr) {
        wrap.append(bunSay('还没写过玩后感。点开上面的存档，或者给整张卡写一篇吧～', { opacity: '0.7', fontSize: '0.8em' }));
      }
      return true;
    };
    rvBus.add(paint);
    paint();
    return wrap;
  }
  // 手账用：一张卡一页（卡的分和玩后感 + 它存档的评价，新写的在前）
  function journalCards() {
    const store = loadStore();
    const R = rvOf(store);
    const out = [];
    for (const av of new Set([...Object.keys(R.c), ...Object.keys(R.s)])) {
      const cr = R.c[av] && !isEmptyRv(R.c[av]) ? R.c[av] : null;
      const saves = Object.entries(R.s[av] || {}).map(([id, r]) => ({ id, ...r, title: metaOf(store, av, id).n || r.t || id }))
        .sort((a, b) => (b.up || b.at || 0) - (a.up || a.at || 0));
      if (!cr && !saves.length) continue;
      const sc = cardScore(store, av);
      const last = Math.max(cr?.up || cr?.at || 0, ...saves.map((x) => x.up || x.at || 0));
      out.push({ av, card: cr, saves, score: sc.v, auto: sc.auto, last });
    }
    return out.sort((a, b) => b.last - a.last);
  }
  // ---------- 批量写玩后感：一列卡（或最近玩过的存档），每行星星 + 心情 + 一句话，写完一起存 ----------
  const bt = { kind: 'card', q: '', todo: true, show: 20 };
  // 翻一翻：一条存档的开头和最后几段（只留正文），写玩后感时想得起来是哪一段
  async function savePeek(s) {
    const r = await P.fetch(stUrl('api/chats/get'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ ch_name: chars()[charIndex(s.av)]?.name || '', file_name: s.id, avatar_url: s.av }) });
    if (!r.ok) throw new Error('这条存档打不开');
    const j = await r.json();
    const msgs = (Array.isArray(j) ? j : Object.values(j || {})).filter((m) => m && typeof m.mes === 'string' && !m.is_system);
    const seg = (m) => ({ me: !!m.is_user, who: String(m.name || '').trim(), t: bodyOf(m.mes).trim() });
    const said = msgs.map(seg).filter((x) => x.t);
    const mine = said.filter((x) => x.me);
    const from = parseTs(msgs.find((m) => parseTs(m.send_date))?.send_date);
    return { me: mine[mine.length - 1]?.who || '', from, head: said.slice(0, 2), tail: said.slice(Math.max(2, said.length - 4)), n: said.length };
  }
  function batchReview(host, done) {
    const store = loadStore();
    const peeks = new Map(); // 翻过的存档，收起再打开不用重读
    const peekOpen = new Set();
    const snips = new Map(); // 列表预览读不出来、去存档里读到的那一句
    const R = rvOf(store);
    const drafts = new Map();
    const ACC = 'var(--SmartThemeQuoteColor, #c8885a)';
    const BD = 'var(--SmartThemeBorderColor, #666)';
    let saves = null; // 最近玩过的存档，切到「存档」时才去读
    bt.show = 20;
    const keyOf = (kind, av, id) => (kind === 'card' ? `c\n${av}` : `s\n${av}\n${id}`);
    const oldOf = (kind, av, id) => (kind === 'card' ? cardRv(store, av) : saveRv(store, av, id));
    const draftOf = (it) => {
      const k = keyOf(it.kind, it.av, it.id);
      if (!drafts.has(k)) {
        const o = oldOf(it.kind, it.av, it.id);
        drafts.set(k, {
          kind: it.kind, av: it.av, id: it.id, title: it.title, n: it.n, dirty: false,
          stars: o?.stars || 0, text: o?.text || '', moods: [...(o?.moods || [])],
          auto: it.kind === 'card' ? (o ? !!o.auto : saveAvg(store, it.av).n > 0) : false,
        });
      }
      return drafts.get(k);
    };
    const dirtyN = () => [...drafts.values()].filter((d) => d.dirty).length;

    host.append(bunSay('一口气给好几张卡（或存档）打分、写一句话，写完点最下面一起存～ 都可以空着。', { fontSize: '0.85em', padding: '0 2px' }));
    const ctl = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', flexShrink: '0' } });
    const list = el('div', { className: 'xfw-batchlist xfw-scroll', style: { flex: '1', minHeight: '0', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', padding: '2px 1px 8px' } });
    const saveBtn = btn('', () => saveAll(), { flex: '1', textAlign: 'center', padding: '8px', fontWeight: 'bold' });
    const foot = el('div', { className: 'xfw-batchfoot', style: { display: 'flex', gap: '8px', flexShrink: '0', paddingTop: '6px', borderTop: `1px solid ${BD}` } }, [
      saveBtn, btn('返回', () => leave(), { padding: '8px 14px' }),
    ]);
    host.append(ctl, list, foot);
    const paintFoot = () => {
      const n = dirtyN();
      saveBtn.textContent = n ? `保存 ${n} 篇` : '还没写呢';
      Object.assign(saveBtn.style, n ? { opacity: '1', background: ACC, color: 'var(--wbm-on-accent, #fff)' } : { opacity: '0.5', background: '', color: '' });
    };
    async function leave() {
      const n = dirtyN();
      if (n && !(await askConfirm(`还有 ${n} 篇没存`, ['直接返回的话，这些写了的会丢掉。'] ))) return;
      done(false);
    }
    function saveAll() {
      const ds = [...drafts.values()].filter((d) => d.dirty);
      if (!ds.length) return;
      const now = Date.now();
      for (const d of ds) {
        const o = oldOf(d.kind, d.av, d.id);
        const data = { stars: d.kind === 'card' && d.auto ? 0 : d.stars || 0, text: String(d.text || '').trim().slice(0, 4000), moods: d.moods, at: o?.at || now, up: now };
        if (d.kind === 'card') data.auto = !!d.auto;
        else Object.assign(data, { t: o?.t || d.title, n: o?.n || d.n || 0, model: o?.model || '', preset: o?.preset || '' });
        if (d.kind === 'card') {
          if (isEmptyRv(data)) delete R.c[d.av];
          else R.c[d.av] = data;
        } else {
          R.s[d.av] = R.s[d.av] || {};
          if (isEmptyRv(data)) delete R.s[d.av][d.id];
          else R.s[d.av][d.id] = data;
          if (!Object.keys(R.s[d.av]).length) delete R.s[d.av];
        }
      }
      saveStore(store);
      rvChanged();
      toast('success', `小兔把 ${ds.length} 篇收进手账啦`);
      done(true);
    }

    const paintCtl = () => {
      ctl.innerHTML = '';
      const seg = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } }, [
        chip('给卡写', bt.kind === 'card', () => { bt.kind = 'card'; bt.show = 20; paintCtl(); paintList(); }),
        chip('给存档写', bt.kind === 'save', () => { bt.kind = 'save'; bt.show = 20; paintCtl(); paintList(); }),
        el('span', { textContent: '·', style: { opacity: '0.3' } }),
        chip('还没写的', bt.todo, () => { bt.todo = true; bt.show = 20; paintCtl(); paintList(); }),
        chip('全部', !bt.todo, () => { bt.todo = false; bt.show = 20; paintCtl(); paintList(); }),
      ]);
      const q = el('input', { className: 'text_pole', type: 'search', placeholder: bt.kind === 'card' ? '搜卡名…' : '搜卡名、存档名…', value: bt.q, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
      q.addEventListener('input', () => { bt.q = q.value; bt.show = 20; paintList(); });
      ctl.append(seg, q);
    };

    // 这是哪一段：小标签、剧情进度、停在哪一句；「翻一翻」看开头和最后几段
    const whichSave = (it, repaint) => {
      const k = keyOf('save', it.av, it.id);
      const m = metaOf(store, it.av, it.id);
      const open = peekOpen.has(k);
      const line = (label, text, clamp) => el('div', { style: { fontSize: '0.8em', lineHeight: '1.6', opacity: '0.85', ...(clamp ? { display: '-webkit-box', WebkitLineClamp: String(clamp), WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}) } }, [el('span', { textContent: label, style: { opacity: '0.6' } }), text]);
      const kids = [];
      if ((m.tags || []).length) kids.push(line('标签：', m.tags.join('、')));
      if (m.note) kids.push(line('进度：', m.note, open ? 0 : 3));
      const stop = line('停在：', it.snip === undefined ? '…' : it.snip ? quoteSnip(it.snip) : '这一句读不出来，点「翻一翻」看看', open ? 0 : 3);
      if (it.snip === undefined) {
        // 列表预览读不出来的，去读存档本身；一条一条排队读，不一口气全读
        peekQueue = peekQueue.then(async () => {
          if (!host.isConnected) return;
          if (!snips.has(k)) snips.set(k, await lastLineOf({ av: it.av, id: it.id }));
          it.snip = snips.get(k);
          if (stop.isConnected) stop.lastChild.textContent = it.snip ? quoteSnip(it.snip) : '这一句读不出来，点「翻一翻」看看';
        });
      }
      if (!open) kids.push(stop);
      const link = linkText(open ? '收起 ▴' : '翻一翻，想起来是哪段 ▾', () => {
        if (open) peekOpen.delete(k);
        else peekOpen.add(k);
        repaint();
      });
      if (open) {
        const box = el('div', { className: 'xfw-batchpeek', style: { display: 'flex', flexDirection: 'column', gap: '7px', maxHeight: '46vh', overflowY: 'auto', overscrollBehavior: 'contain' } });
        const fillPeek = (x) => {
          box.innerHTML = '';
          if (x.err) return box.append(muted(x.err, { fontSize: '0.8em' }));
          const say = (g) => el('div', { style: { fontSize: '0.82em', lineHeight: '1.65', paddingLeft: '8px', borderLeft: `2px solid ${g.me ? ACC : BD}` } }, [
            el('b', { textContent: g.who || (g.me ? '你' : it.name), style: { display: 'block', fontSize: '0.9em', opacity: '0.7' } }),
            el('div', { textContent: g.t.length > 220 ? (g.tail ? '…' + g.t.slice(-220) : g.t.slice(0, 220) + '…') : g.t, style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }),
          ]);
          const cap = (t) => el('div', { textContent: t, style: { fontSize: '0.75em', opacity: '0.6', letterSpacing: '.05em' } });
          const facts = [x.me ? `你当时是「${x.me}」` : '', x.from ? `${mdText(x.from)}开始聊的` : ''].filter(Boolean).join(' · ');
          if (facts) box.append(cap(facts));
          if (!x.n) box.append(muted('这条里没有读得出来的正文。', { fontSize: '0.8em' }));
          if (x.head.length) box.append(cap('开头'), ...x.head.map(say));
          if (x.tail.length) box.append(cap('最后'), ...x.tail.map((g) => say({ ...g, tail: true })));
        };
        if (peeks.has(k)) fillPeek(peeks.get(k));
        else {
          box.append(bunSay('小兔在翻这条存档…', { fontSize: '0.8em', opacity: '0.7' }));
          savePeek(it).then((x) => peeks.set(k, x), (e) => peeks.set(k, { err: '没翻开：' + errText(e) })).then(() => {
            if (box.isConnected) fillPeek(peeks.get(k));
            const bad = peeks.get(k);
            if (bad?.err) peeks.delete(k); // 没翻开的不记，下次再试
          });
        }
        kids.push(box);
      }
      kids.push(el('div', {}, [link]));
      return el('div', { className: 'xfw-batchwhich', style: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px 10px', borderRadius: '10px', background: 'var(--xfw-soft, rgba(127, 127, 127, 0.08))' } }, kids);
    };
    let peekQueue = Promise.resolve();
    // 一行：头像、名字、这是哪一段、星星、心情、一句话
    const rowOf = (it) => {
      const d = draftOf(it);
      const had = !!oldOf(it.kind, it.av, it.id);
      const wrap = el('div', { className: 'xfw-batchrow', style: { display: 'flex', flexDirection: 'column', gap: '7px', padding: '10px 11px', borderRadius: '12px', border: `1px solid ${BD}` } });
      let moodOpen = false;
      const mark = () => {
        d.dirty = true;
        wrap.style.borderColor = ACC;
        wrap.style.boxShadow = `inset 3px 0 0 ${ACC}`;
        paintFoot();
      };
      const paint = () => {
        wrap.innerHTML = '';
        if (d.dirty) Object.assign(wrap.style, { borderColor: ACC, boxShadow: `inset 3px 0 0 ${ACC}` });
        const pic = img(thumbUrl('avatar', it.av), '40px');
        Object.assign(pic.style, { height: '52px', borderRadius: '6px' });
        wrap.append(el('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, [
          pic,
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('b', { textContent: it.kind === 'card' ? it.name : it.title, style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
            muted(it.kind === 'card' ? `上次玩：${ago(it.last)}` : `${it.name} · ${it.n} 楼 · ${ago(it.last)}`, { fontSize: '0.75em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }),
          ]),
          d.dirty ? el('span', { textContent: '改过', style: { fontSize: '0.7em', padding: '1px 7px', borderRadius: '999px', background: ACC, color: 'var(--wbm-on-accent, #fff)', flexShrink: '0' } })
            : had ? el('span', { textContent: '写过', style: { fontSize: '0.7em', opacity: '0.55', flexShrink: '0' } }) : null,
        ].filter(Boolean)));
        if (it.kind === 'save') wrap.append(whichSave(it, paint));
        // 星星：卡如果按存档平均，先显示平均分，点一下就改成自己打
        const avg = it.kind === 'card' ? saveAvg(store, it.av) : null;
        const useAvg = it.kind === 'card' && d.auto;
        wrap.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } }, [
          starsEl(useAvg ? avg.v : d.stars, { size: '1.4em', pick: (v) => { d.stars = v; d.auto = false; mark(); paint(); } }),
          muted(useAvg ? (avg.n ? `按存档平均 ${starNum(avg.v)}★，点星星改成自己打` : '按存档平均（还没有）') : d.stars ? `${d.stars} 星` : '不打分也行', { fontSize: '0.75em' }),
          it.kind === 'card' && !useAvg && avg.n ? chip('按存档平均', false, () => { d.auto = true; d.stars = 0; mark(); paint(); }, { fontSize: '0.72em', padding: '1px 8px' }) : null,
        ].filter(Boolean)));
        // 心情：选了的排一行，「心情 ▾」展开挑
        const toggle = (k) => {
          const i = d.moods.indexOf(k);
          if (i >= 0) d.moods.splice(i, 1);
          else d.moods.push(k);
          mark();
          paint();
        };
        const mrow = el('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' } }, [
          ...d.moods.map((k) => moodTag(k, true, () => toggle(k), { fontSize: '0.75em' })),
          chip(moodOpen ? '收起 ▴' : d.moods.length ? '＋ ▾' : '心情 ▾', moodOpen, () => { moodOpen = !moodOpen; paint(); }, { fontSize: '0.75em', padding: '2px 9px' }),
        ]);
        wrap.append(mrow);
        if (moodOpen) {
          const mine = [...new Set([...R.my, ...d.moods.filter((k) => k.startsWith('my:')).map((k) => k.slice(3))])].map((w) => 'my:' + w);
          wrap.append(el('div', { className: 'xfw-batchmoods', style: { display: 'flex', gap: '5px', flexWrap: 'wrap', padding: '6px', borderRadius: '10px', border: `1px dashed ${BD}` } },
            [...MOODS.map((m) => m.id), ...mine].filter((k) => !d.moods.includes(k)).map((k) => moodTag(k, false, () => toggle(k), { fontSize: '0.75em' }))));
        }
        const ta = el('textarea', { className: 'text_pole', rows: 2, value: d.text, placeholder: '写一句…（可以空着）', style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.6', fontSize: '0.92em' } });
        ta.addEventListener('input', () => { d.text = ta.value; mark(); });
        wrap.append(ta);
      };
      paint();
      return wrap;
    };

    const nameOf = (av) => chars()[charIndex(av)]?.name || '（卡不在了）';
    async function paintList(keep) {
      const y = keep ? list.scrollTop : 0;
      list.innerHTML = '';
      const q = bt.q.trim().toLowerCase();
      let items;
      if (bt.kind === 'card') {
        items = cardList().filter((c) => c.last).sort((a, b) => b.last - a.last)
          .map((c) => ({ kind: 'card', av: c.avatar, id: '', name: c.name, last: c.last }));
      } else {
        if (!saves) {
          list.append(bunSay('小兔在翻最近玩过的存档…', { opacity: '0.7', padding: '8px 2px' }));
          try {
            saves = await recentSaves(60);
          } catch (e) {
            saves = [];
          }
          if (bt.kind !== 'save' || !list.isConnected) return;
          list.innerHTML = '';
        }
        items = saves.map((x) => ({ kind: 'save', av: x.av, id: x.id, name: nameOf(x.av), title: saveTitle(store, x), n: x.n, last: x.last, snip: snipOf(x.mes) || snips.get(keyOf('save', x.av, x.id)) }));
      }
      if (q) items = items.filter((it) => `${it.name}\n${it.title || ''}`.toLowerCase().includes(q));
      if (bt.todo) items = items.filter((it) => drafts.get(keyOf(it.kind, it.av, it.id))?.dirty || !oldOf(it.kind, it.av, it.id));
      if (!items.length) {
        list.append(bunSay(q ? '小兔没找到…换个词试试？' : bt.todo ? '都写过啦，切到「全部」可以改～' : '这里还空空的', { opacity: '0.7', padding: '8px 2px' }));
        return;
      }
      for (const it of items.slice(0, bt.show)) list.append(rowOf(it));
      if (items.length > bt.show) {
        list.append(btn(`再多看 20 个（还有 ${items.length - bt.show}）`, () => { bt.show += 20; paintList(true); }, { textAlign: 'center', padding: '8px' }));
      }
      list.scrollTop = y;
    }
    paintCtl();
    paintFoot();
    paintList();
    return leave;
  }
  // 手账用：所有玩后感排成一列
  function journal() {
    const store = loadStore();
    const R = rvOf(store);
    const out = [];
    for (const [av, r] of Object.entries(R.c)) {
      if (!String(r.text || '').trim() && !(r.moods || []).length && !r.stars) continue;
      const sc = cardScore(store, av);
      out.push({ kind: 'card', av, id: '', title: '整张卡', stars: sc.v, auto: sc.auto, ...r, stars2: r.stars });
    }
    for (const [av, m] of Object.entries(R.s)) {
      for (const [id, r] of Object.entries(m)) out.push({ kind: 'save', av, id, ...r, title: metaOf(store, av, id).n || r.t || id });
    }
    return out.sort((a, b) => (b.at || 0) - (a.at || 0)).map((x) => ({ ...x, stars: x.kind === 'card' ? cardScore(store, x.av).v : x.stars }));
  }

  // ==========================================================
  //  存档：每张卡在酒馆里的聊天文件。备注名、小标签、进度、置顶都存在扩展设置里，文件本身不改名
  //  store.saves = { 头像: { 存档名(不带 .jsonl): { n 备注名, tags, note 进度, pin 钉住的时间 } } }
  // ==========================================================
  const SAVE_TAGS = ['糖', '刀', '完结', '进行中'];
  const savesOf = (store) => (store.saves && typeof store.saves === 'object' ? store.saves : (store.saves = {}));
  const metaOf = (store, av, id) => savesOf(store)[av]?.[id] || {};
  function setMeta(store, av, id, patch) {
    const S = savesOf(store);
    const m = { ...(S[av]?.[id] || {}), ...patch };
    for (const k of ['n', 'note', 'pin']) if (!m[k]) delete m[k];
    if (!m.tags?.length) delete m.tags;
    S[av] = S[av] || {};
    if (Object.keys(m).length) S[av][id] = m;
    else delete S[av][id];
    if (!Object.keys(S[av]).length) delete S[av];
    saveStore(store);
  }
  const chatIdOf = (f) => String(f || '').replace(/\.jsonl$/i, '');
  const curChatId = () => {
    try {
      return String(ctx().getCurrentChatId?.() || '');
    } catch (e) {
      return '';
    }
  };
  const isCurSave = (s) => s.av === currentCardAvatar() && s.id === curChatId();
  const toSave = (av, x) => ({
    av, id: chatIdOf(x.file_name), file: String(x.file_name), n: Math.max(0, Number(x.chat_items) || 0),
    last: parseTs(x.last_mes) || 0, mes: String(x.mes || ''), empty: !!x.is_empty,
  });
  // 存档的显示名：起了备注名用备注名；没起的，酒馆默认名「卡名 - 2026-11-02@14h22m10s」显示成日期
  function saveTitle(store, s) {
    const m = metaOf(store, s.av, s.id);
    if (m.n) return m.n;
    const d = s.id.match(/(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m/);
    const br = s.id.match(/(branch|checkpoint)\s*#\s*(\d+)/i);
    const brText = br ? ` · ${/^b/i.test(br[1]) ? '分支' : '存档点'} #${br[2]}` : '';
    if (d) return `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')} ${d[4].padStart(2, '0')}:${d[5].padStart(2, '0')}${brText} · 未命名`;
    const nm = chars()[charIndex(s.av)]?.name || '';
    return nm && s.id.startsWith(nm + ' - ') ? s.id.slice(nm.length + 3) : s.id;
  }
  async function chatsOf(av) {
    const r = await P.fetch(stUrl('api/characters/chats'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ avatar_url: av }) });
    if (!r.ok) throw new Error('酒馆返回 ' + r.status);
    const j = await r.json();
    if (!j || j.error) return [];
    return (Array.isArray(j) ? j : Object.values(j)).filter((x) => x && x.file_name).map((x) => toSave(av, x));
  }
  // 最近玩过的存档（跨卡）：新版酒馆有现成的接口；没有的话按最近聊过的卡一张张读
  async function recentSaves(max = 40, cardsMax = 12) {
    try {
      // 多要一些：只有开场白的存档（导入时酒馆自动建的）要筛掉
      const r = await P.fetch(stUrl('api/chats/recent'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ max: max * 3 + 30 }) });
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j)) {
          return j.filter((x) => x && x.file_name && x.avatar && !x.group && charIndex(x.avatar) >= 0).map((x) => toSave(x.avatar, x))
            .filter(started).sort((a, b) => b.last - a.last).slice(0, max);
        }
      }
    } catch (e) { /* 下面换个办法 */ }
    const cards = cardList().filter((c) => c.last).sort((a, b) => b.last - a.last).slice(0, cardsMax);
    const out = [];
    for (const c of cards) {
      try {
        out.push(...(await chatsOf(c.avatar)));
      } catch (e) { /* 这张读不到就跳过 */ }
    }
    return out.filter(started).sort((a, b) => b.last - a.last).slice(0, max);
  }
  // 置顶的存档（跨卡）
  async function pinnedSaves(store) {
    const out = [];
    for (const [av, ids] of Object.entries(savesOf(store))) {
      if (charIndex(av) < 0 || !Object.values(ids).some((m) => m.pin)) continue;
      try {
        const list = await chatsOf(av);
        for (const s of list) if (metaOf(store, av, s.id).pin) out.push(s);
      } catch (e) { /* 跳过 */ }
    }
    return out.sort((a, b) => b.last - a.last);
  }
  // 只有开场白（或者什么都没有）的存档：导入、点开卡时酒馆自动建的，还没真正聊过
  const started = (s) => s.n >= 2;
  const sortSaves = (store, list) => [...list].sort((a, b) => (metaOf(store, b.av, b.id).pin ? 1 : 0) - (metaOf(store, a.av, a.id).pin ? 1 : 0)
    || Number(started(b)) - Number(started(a)) || b.last - a.last);
  // 「停在」那一句：只取正文（<content> 里的）；状态栏、代码块、折叠块整段去掉，再一行行筛掉像状态栏的
  //（「时间：深夜」这种键值、带 | 的、表情开头的、【标题】、中文太少的），剩下的取最后一截。
  // 酒馆给的预览可能只有结尾一截，筛完什么都不剩就不显示
  // 整段去掉的标签：状态栏、面板，还有预设让 AI 在正文后面追加的「续写 / 分支 / 选项 / 小剧场」
  const STATUS_TAG = /<((?:details|style|script|summary|statusblock|status|state|panel|branch\w*|options?|choices?|[a-z_-]*(?:status|state|panel|bar|info|board)[a-z_-]*|[^\s>\/]*(?:状态|面板|属性|信息栏|续写|分支|选项|小剧场)[^\s>\/]*))(?=[\s>\/])[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
  function statusLine(x) {
    const zh = (x.match(/[\u4e00-\u9fff]/g) || []).length;
    if (!zh || zh / (x.replace(/[\s\p{P}]/gu, '').length || 1) < 0.35) return true;
    if (/^[|｜#>*\-=_~·•]/.test(x) || (x.match(/[|｜]/g) || []).length >= 2) return true;
    if (/^\p{Extended_Pictographic}/u.test(x)) return true;
    if (/^[【\[〔［].{0,14}[】\]〕］]$/.test(x)) return true;
    if (x.length < 24 && /\d/.test(x) && !/[。！？…」”]/.test(x)) return true;
    // 很短、又没有句末标点的一行：「》故事未定《」这种底部标记、小标题
    if (x.length <= 12 && !/[。！？…」”』!?～~]/.test(x)) return true;
    if (/^[【\[〔［(（]?[^\s「」“”"『』，。！？]{1,10}[】\]〕］)）]?\s*[：:]/.test(x) && !/[：:]\s*[「“"『]/.test(x)) return true;
    return false;
  }
  // class / id 里带 status、state、panel、状态 的块（美化过的状态栏常这样写），按元素整个去掉
  function dropStatusEls(t) {
    if (!/<[a-z][^>]*\b(?:class|id)\s*=/i.test(t)) return t;
    try {
      const tp = doc.createElement('template');
      tp.innerHTML = t;
      tp.content.querySelectorAll('details,style,script,[class*="status" i],[id*="status" i],[class*="state" i],[class*="panel" i],[class*="状态"],[id*="状态"]').forEach((n) => n.remove());
      return tp.innerHTML;
    } catch (e) {
      return t;
    }
  }
  function snipOf(mes) {
    const t = bodyOf(mes).replace(/\n/g, ' ').replace(/^[….。，,、\s]+/, '');
    if (!/[\u4e00-\u9fff]/.test(t)) return '';
    return t.length > 46 ? '…' + t.slice(-46) : t;
  }
  // 思维链：<think> / <thinking> / <reasoning> / <cot> / <思考> / <思维链> 整段去掉；只剩结尾标签的（预览从中间截的），前面都去掉；
  // 只有开头没有结尾的（被截断了），从开头往后都去掉
  const THINK = '(?:think|thinking|reasoning|cot|思考|思维链|思维)';
  const THINK_BLOCK = new RegExp(`<(${THINK})(?=[\\s>])[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
  const THINK_TAIL = new RegExp(`^[\\s\\S]*<\\/${THINK}\\s*>`, 'i');
  const THINK_HEAD = new RegExp(`<${THINK}(?=[\\s>])[^>]*>[\\s\\S]*$`, 'i');
  function bodyOf(mes) {
    let t = String(mes || '').replace(THINK_BLOCK, '\n').replace(THINK_TAIL, '\n').replace(THINK_HEAD, '\n');
    // 正文在 <content> 里：取最后一个 </content> 和它前面最近的 <content> 之间（思维链里提到「<content>」这几个字也不会认错）
    const low = t.toLowerCase();
    const end = low.lastIndexOf('</content>');
    if (end >= 0) {
      const start = low.lastIndexOf('<content>', end);
      t = t.slice(start >= 0 ? start + 9 : 0, end);
    } else {
      const start = low.lastIndexOf('<content>');
      if (start >= 0) t = t.slice(start + 9);
    }
    t = dropStatusEls(t.replace(/```[\s\S]*?(?:```|$)/g, '\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '\n').replace(STATUS_TAG, '\n'));
    // 预览从状态栏中间开始截的：前面没有开头标签，只剩结尾标签
    t = t.replace(/^[\s\S]*<\/(?:statusblock|status|state|branch\w*|options?|choices?|[^\s>]*(?:状态|面板|续写|分支|选项|小剧场)[^\s>]*)\s*>/i, '\n');
    const lines = t.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '\n').split(/\n+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x && !statusLine(x));
    return lines.join('\n');
  }

  // 切进某个存档：先打开这张卡，再换到那个聊天文件
  async function enterSave(s) {
    if (isCurSave(s)) return closePanel();
    await openCard(s.av);
    if (curChatId() === s.id) return;
    const open = ctx().openCharacterChat || (await stModule('script.js'))?.openCharacterChat;
    if (typeof open !== 'function') throw new Error('这个酒馆版本切不了存档，请在酒馆的「管理聊天文件」里选');
    await open(s.id);
  }
  // 小兔的空间 · 未完的故事：贴了「进行中」的排前面；没贴标签的要满 30 楼、超过 7 天没碰；贴了「完结」的不算
  async function unfinishedSaves(max = 3) {
    const store = loadStore();
    const tagsOf = (s) => metaOf(store, s.av, s.id).tags || [];
    const pool = new Map();
    const add = (s) => { if (charIndex(s.av) >= 0) pool.set(s.av + '\n' + s.id, s); };
    for (const [av, ids] of Object.entries(savesOf(store))) {
      if (charIndex(av) < 0 || !Object.values(ids).some((m) => (m.tags || []).includes('进行中'))) continue;
      try {
        (await chatsOf(av)).forEach(add);
      } catch (e) { /* 这张读不到就跳过 */ }
    }
    try {
      (await recentSaves(150, 40)).forEach(add);
    } catch (e) { /* 同上 */ }
    const now = Date.now();
    const list = [...pool.values()].filter((s) => started(s) && !isCurSave(s) && !tagsOf(s).includes('完结'));
    const going = list.filter((s) => tagsOf(s).includes('进行中'));
    const rest = list.filter((s) => !tagsOf(s).includes('进行中') && s.n >= 30 && s.last && now - s.last > 7 * 864e5);
    const newest = (a, b) => b.last - a.last;
    const seenCard = new Set();
    const one = [...going.sort(newest), ...rest.sort(newest)].filter((s) => !seenCard.has(s.av) && seenCard.add(s.av));
    const out = [];
    for (const s of one.slice(0, max)) {
      out.push({
        ...s, name: chars()[charIndex(s.av)]?.name || '', title: saveTitle(store, s), note: String(metaOf(store, s.av, s.id).note || '').trim(),
        snip: snipOf(s.mes) || (await lastLineOf(s)), going: tagsOf(s).includes('进行中'),
      });
    }
    return out;
  }
  // 存档列表给的「最后一句」只是酒馆的预览，可能截在思维链、状态栏或 HTML 中间，清完就空了。
  // 这时去读这条存档本身，从最后一条往前找，找到第一句读得出来的正文
  async function lastLineOf(s) {
    try {
      const r = await P.fetch(stUrl('api/chats/get'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ ch_name: chars()[charIndex(s.av)]?.name || '', file_name: s.id, avatar_url: s.av }) });
      const j = r.ok ? await r.json() : [];
      const msgs = (Array.isArray(j) ? j : Object.values(j || {})).filter((m) => m && typeof m.mes === 'string' && !m.is_system);
      const tail = msgs.slice(-6).reverse();
      for (const m of [...tail.filter((x) => !x.is_user), ...tail.filter((x) => x.is_user)]) {
        const t = snipOf(m.mes);
        if (t) return t;
      }
    } catch (e) { /* 读不到就算了 */ }
    return '';
  }
  // ==========================================================
  //  小兔的空间 · 私人书房：写好一句话悬念的卡就是书架上的书。挑法四种；口味不调 API，按她玩过的卡算
  //  store.book = { mode, recent: [最近 20 本], fb: { tags: { 标签: 分 }, cards: { 头像: 分 } }, taken: { av, name, rank, at } }
  // ==========================================================
  const BOOK_MODES = [['taste', '小兔猜你喜欢'], ['new', '书架最外围'], ['dust', '落灰的书架'], ['all', '书架大扫除']];
  const bookOf = (store) => {
    const b = store.book && typeof store.book === 'object' ? store.book : (store.book = {});
    if (!BOOK_MODES.some(([k]) => k === b.mode)) b.mode = 'taste';
    if (!Array.isArray(b.recent)) b.recent = [];
    if (!b.fb || typeof b.fb !== 'object') b.fb = {};
    for (const k of ['tags', 'cards']) if (!b.fb[k] || typeof b.fb[k] !== 'object') b.fb[k] = {};
    if (!b.fb.at) b.fb.at = Date.now(); // 标签上攒的「好玩」从什么时候开始褪
    // 她在房间里最近一次怎么说这张卡：{ 头像: { a: 'good' | 'ok' | 'meh' | 'bad', at } }；以前答过的从记录里补上
    if (!b.told || typeof b.told !== 'object') {
      b.told = {};
      for (const [av, v] of Object.entries(b.fb.cards)) if (v < 0) b.told[av] = { a: v <= -2 ? 'bad' : 'meh', at: Date.now() };
      for (const x of [...(Array.isArray(b.log) ? b.log : [])].reverse()) {
        b.told[x.av] = { a: x.ans, at: x.at || Date.now() };
      }
    }
    return b;
  };
  const tagNamesOf = (store, av) => shownTagsOf(store, av).map((e) => e.it.n);
  const bookPool = (store) => {
    const T = teases(store);
    return cardList().filter((c) => T[c.avatar]?.t);
  };
  // 口味：玩过的卡里，聊得越多（酒馆记的聊天大小）、星星越高，它身上的标签越加分（三星不加不减，没打分只看聊了多少）；
  // 隔得越久没聊的卡比重越轻（见 fade）；每本书的分 = 它的标签的平均分 + 她回答「好玩 / 不好玩」攒下来的分
  // 口味会变：隔得越久，比重越轻，每过 60 天减半（一个月剩七成，两个月剩一半，半年剩一成多）。
  // 喜欢的、不喜欢的一样褪；又聊起来就马上回到足分
  const TASTE_HALF = 60;
  const fade = (t, now = Date.now()) => (t ? Math.pow(0.5, Math.max(0, now - t) / 864e5 / TASTE_HALF) : 1);
  // 她说过一般般 / 不好玩的卡，抽的时候机会打几折：刚说完最低（一般般 4 折、不好玩 1.5 折，这是保底，不会到 0），
  // 之后跟着时间慢慢涨回来，每过 60 天补上差的一半
  const SHY = { meh: 0.4, bad: 0.15 };
  // 这张卡最近一次的评价：房间里答的、手账里打的星，哪个晚听哪个。1 星（含平均 1.5）当不好玩，2 星当一般般，再高的不打折
  function verdictOf(store) {
    const { told } = bookOf(store);
    const R = rvOf(store);
    const when = (r) => Number(r?.up || r?.at) || 0;
    return (av) => {
      const t = told[av] || null;
      const sc = cardScore(store, av);
      if (!sc.v) return t;
      const at = sc.auto ? Math.max(0, ...Object.values(R.s[av] || {}).filter((r) => Number(r.stars) > 0).map(when)) : when(R.c[av]);
      return t && t.at >= at ? t : { a: sc.v <= 1.5 ? 'bad' : sc.v <= 2 ? 'meh' : 'ok', at, stars: sc.v };
    };
  }
  function shyOf(store, now = Date.now()) {
    const last = verdictOf(store);
    const memo = new Map(); // 一次十连要问好多遍，算过的记着
    return (av) => {
      if (!memo.has(av)) {
        const v = last(av);
        memo.set(av, SHY[v?.a] ? 1 - (1 - SHY[v.a]) * fade(v.at, now) : 1);
      }
      return memo.get(av);
    };
  }
  // 上次聊是什么时候：优先用聊天记录里最后一条消息的时间（换手机、搬文件会把文件日期改成当天），没翻过才用酒馆记的；
  // 只打过星、没有聊天的，看玩后感是什么时候写的
  function lastPlayed(store, c, times) {
    const real = Stats.scanned?.(chars()[c.idx]) ? times.get(c.avatar) : 0;
    if (real || c.last) return real || c.last;
    const R = rvOf(store);
    return Math.max(0, ...[R.c[c.avatar], ...Object.values(R.s[c.avatar] || {})].map((r) => Number(r?.up || r?.at) || 0));
  }
  // 每个标签攒了多少：sum 加的分，k 折过的张数（越久没聊越不算数），n 玩过几张，last 最近一次，stars 打过的星，top 聊得最多的那张
  function tasteTags(store) {
    const T = new Map();
    const times = Stats.lastTimes?.() || new Map();
    const now = Date.now();
    let played = 0;
    for (const c of cardList()) {
      const size = Number(chars()[c.idx]?.chat_size) || 0;
      const sc = cardScore(store, c.avatar);
      if (!size && !sc.v) continue;
      played++;
      let w = Math.min(1.5, Math.log10(1 + size / 1000) / 2.5);
      if (sc.v) w += (sc.v - 3) * (sc.auto ? 0.4 : 0.8);
      const last = lastPlayed(store, c, times);
      const d = fade(last, now);
      for (const e of shownTagsOf(store, c.avatar)) {
        let x = T.get(e.it.n);
        if (!x) T.set(e.it.n, x = { tag: e.it.n, g: e.g, root: e.parent?.n || e.it.n, sum: 0, k: 0, n: 0, last: 0, stars: [], top: '', topSize: -1 });
        x.sum += w * d;
        x.k += d;
        x.n++;
        x.last = Math.max(x.last, last);
        if (sc.v) x.stars.push(sc.v);
        if (size > x.topSize) {
          x.topSize = size;
          x.top = c.name;
        }
      }
    }
    return { T, played };
  }
  const saidOf = (b, t) => (b.fb.tags[t] || 0) * fade(b.fb.at);
  const affOf = (T, b, t) => (T.get(t)?.sum || 0) / ((T.get(t)?.k || 0) + 2) + saidOf(b, t);
  function tasteScores(store, avs) {
    const b = bookOf(store);
    const { T } = tasteTags(store);
    const out = new Map();
    for (const av of avs) {
      const ts = tagNamesOf(store, av);
      out.set(av, (ts.length ? ts.reduce((n, t) => n + affOf(T, b, t), 0) / ts.length : 0) + (b.fb.cards[av] || 0));
    }
    return out;
  }
  // 「小兔眼里的你」：把上面这套分数摆成书架给她看，不另外算一套。
  // 取玩过的标签种类最多的两组（一般是题材、元素），每组最合口味的 7 个；分数低于 0 的是放在最里面的
  function bookTaste() {
    const store = loadStore();
    const b = bookOf(store);
    const { T, played } = tasteTags(store);
    const all = [...T.values()].map((x) => ({
      tag: x.tag, g: x.g, root: x.root, n: x.n, top: x.topSize > 0 ? x.top : '', score: affOf(T, b, x.tag), said: saidOf(b, x.tag), last: x.last,
      stars: x.stars.length ? x.stars.reduce((p, v) => p + v, 0) / x.stars.length : 0,
    }));
    const kinds = (g) => all.filter((x) => x.g === g).length;
    const groups = store.scheme.groups.filter((g) => kinds(g) >= 2).sort((p, q) => kinds(q) - kinds(p)).slice(0, 2)
      .sort((p, q) => store.scheme.groups.indexOf(p) - store.scheme.groups.indexOf(q));
    const mine = all.filter((x) => groups.includes(x.g)).sort((p, q) => q.score - p.score || q.n - p.n);
    // 大类占了几成：一张卡只算一次
    const share = new Map();
    const g0 = groups[0];
    if (g0) {
      for (const c of cardList()) {
        if (!(Number(chars()[c.idx]?.chat_size) || 0) && !cardScore(store, c.avatar).v) continue;
        for (const r of new Set(shownTagsOf(store, c.avatar).filter((e) => e.g === g0).map((e) => T.get(e.it.n)?.root))) share.set(r, (share.get(r) || 0) + 1);
      }
    }
    const [root, rootN] = [...share].sort((p, q) => q[1] - p[1])[0] || ['', 0];
    return {
      played,
      shelves: groups.map((g) => ({ name: g.name, tags: mine.filter((x) => x.g === g && x.score > 0).slice(0, 7) })).filter((x) => x.tags.length),
      inner: mine.filter((x) => x.score < 0).reverse().slice(0, 3),
      root, share: played ? Math.round((rootN / played) * 10) : 0,
    };
  }
  // 她回答过的「好玩 / 不好玩」，新的在前；以前没记下时间的，从攒的分里认出来
  function bookSaid() {
    const store = loadStore();
    const b = bookOf(store);
    const log = Array.isArray(b.log) ? b.log : [];
    const seen = new Set();
    const out = [];
    const add = (av, ans, name, tags) => {
      const c = chars()[charIndex(av)];
      if (seen.has(av) || !(c?.name || name)) return;
      seen.add(av);
      out.push({ av, ans, name: c?.name || name, tags: Array.isArray(tags) ? tags : [] });
    };
    for (const x of log) add(x.av, x.ans, x.name, x.tags);
    for (const [av, v] of Object.entries(b.fb.cards)) if (v) add(av, v <= -2 ? 'bad' : v < 0 ? 'meh' : v >= 1.5 ? 'good' : 'ok');
    return out;
  }
  // 挑下一本：最近 20 本不再出现（全看过了就从头来）；rank = 这本在小兔的口味排名里排前一半还是后一半
  function bookNext(mode) {
    const store = loadStore();
    const b = bookOf(store);
    if (BOOK_MODES.some(([k]) => k === mode)) b.mode = mode;
    const pool = bookPool(store);
    if (!pool.length) {
      saveStore(store);
      return null;
    }
    const seen = new Set(b.recent);
    let cand = pool.filter((c) => !seen.has(c.avatar));
    if (!cand.length) {
      b.recent = b.recent.slice(0, 1);
      cand = pool.filter((c) => c.avatar !== b.recent[0]);
      if (!cand.length) cand = pool;
    }
    const now = Date.now();
    const day = 864e5;
    const taste = tasteScores(store, pool.map((c) => c.avatar));
    const shy = shyOf(store, now);
    const weight = (c) => {
      if (b.mode === 'taste') return Math.exp(1.6 * Math.max(-4, Math.min(4, taste.get(c.avatar) || 0)));
      if (b.mode === 'new') return Math.exp(-(c.added ? (now - c.added) / day : 365) / 45) + 0.03; // 新加进来的更容易出现
      if (b.mode === 'dust') return (c.last ? Math.min(400, (now - c.last) / day) + 1 : 200) * shy(c.avatar); // 很久没聊、没聊过的；说过不好玩的别因为放久了又冒出来
      return shy(c.avatar);
    };
    const ws = cand.map(weight);
    let r = Math.random() * ws.reduce((a, x) => a + x, 0);
    let pick = cand[cand.length - 1];
    for (let i = 0; i < cand.length; i++) {
      r -= ws[i];
      if (r <= 0) {
        pick = cand[i];
        break;
      }
    }
    const me = taste.get(pick.avatar) || 0;
    const higher = [...taste.values()].filter((v) => v > me).length;
    b.recent = [pick.avatar, ...b.recent.filter((x) => x !== pick.avatar)].slice(0, 20);
    saveStore(store);
    const c = chars()[charIndex(pick.avatar)];
    const sc = cardScore(store, pick.avatar);
    return {
      av: pick.avatar, name: c?.name || '', mode: b.mode, rank: higher <= (pool.length - 1) / 2 ? 'front' : 'back',
      tease: fill(teases(store)[pick.avatar].t, c?.name || ''), sum: fill(sums(store)[pick.avatar] || '', c?.name || ''),
      stars: sc.v || 0, thumb: thumbUrl('avatar', pick.avatar),
    };
  }
  // 「去见他」：记下挑走了哪本（下次进门问玩得怎么样），再打开这张卡
  async function bookTake(info) {
    const store = loadStore();
    bookOf(store).taken = { av: info.av, name: info.name, rank: info.rank, at: Date.now() };
    saveStore(store);
    await openCard(info.av);
  }
  function bookTaken() {
    const t = bookOf(loadStore()).taken;
    if (!t || charIndex(t.av) < 0) return null;
    return { ...t, name: chars()[charIndex(t.av)]?.name || t.name, thumb: thumbUrl('avatar', t.av) };
  }
  // 好玩 / 不赖嘛：这本和它的标签都加分；不好玩：只把这一本往里放（可能只是这本没写好）；一般般先不动；还没玩呢：直接消掉。
  // 一般般、不好玩会接着问是标签还是这张卡，见 bookReason
  // 给几个标签加减分：先把以前攒的按时间褪一褪，再加这次的
  function markTags(b, names, by) {
    const k = fade(b.fb.at);
    for (const g of Object.keys(b.fb.tags)) {
      b.fb.tags[g] = Math.round(b.fb.tags[g] * k * 1000) / 1000;
      if (Math.abs(b.fb.tags[g]) < 0.01) delete b.fb.tags[g];
    }
    b.fb.at = Date.now();
    for (const g of names) b.fb.tags[g] = Math.max(-3, Math.min(3, (b.fb.tags[g] || 0) + by));
  }
  // 「一般般 / 不好玩」之后多问一句用的：这张卡的标签（题材、元素在前），score = 现在小兔觉得她多喜欢
  function bookTags(av) {
    const store = loadStore();
    const b = bookOf(store);
    const { T } = tasteTags(store);
    const es = shownTagsOf(store, av);
    const many = (g) => g.items.reduce((n, it) => n + 1 + (it.kids || []).length, 0);
    return es.sort((p, q) => many(q.g) - many(p.g)).slice(0, 9).map((e) => ({ n: e.it.n, score: affOf(T, b, e.it.n) }));
  }
  // 问出来的原因：挑了标签 → 只扣那几个标签；没挑 = 这张卡差点意思 → 只扣这张卡（「不好玩」答的时候已经扣过了）
  function bookReason(av, ans, tags) {
    const store = loadStore();
    const b = bookOf(store);
    if (tags.length) markTags(b, tags, ans === 'bad' ? -0.6 : -0.3);
    else if (ans === 'meh') b.fb.cards[av] = Math.max(-6, Math.min(6, (b.fb.cards[av] || 0) - 0.8));
    if (!Array.isArray(b.log)) b.log = [];
    let x = b.log[0]?.av === av && b.log[0]?.ans === ans ? b.log[0] : null;
    if (!x) b.log = [x = { av, name: chars()[charIndex(av)]?.name || '', ans, at: Date.now() }, ...b.log].slice(0, 20);
    if (tags.length) x.tags = tags;
    saveStore(store);
  }
  function bookAnswer(ans) {
    const store = loadStore();
    const b = bookOf(store);
    const t = b.taken;
    if (!t) return null;
    const [card, tag] = { good: [1.5, 0.3], ok: [0.8, 0.15], bad: [-3, 0] }[ans] || [0, 0];
    if (card) b.fb.cards[t.av] = Math.max(-6, Math.min(6, (b.fb.cards[t.av] || 0) + card));
    if (tag) markTags(b, tagNamesOf(store, t.av), tag);
    if (ans !== 'not') b.told[t.av] = { a: ans, at: Date.now() };
    if (card) b.log = [{ av: t.av, name: t.name || '', ans, at: Date.now() }, ...(Array.isArray(b.log) ? b.log : [])].slice(0, 20);
    delete b.taken;
    saveStore(store);
    return t.rank || 'front';
  }
  // ==========================================================
  //  小兔的空间 · 旧日来信：很久没回去的存档里的角色，给她写一封信（副 API 写；只提这条存档里真发生过的事）
  //  store.letters = { list: [{ id, av, chat, name, save, title, body, sign, ps, at, read }], every 几天一封, last, failAt, off: { '头像\n存档': 1 } }
  //  store.letterPre = 写信用的小兔设定（和整理、灵感一样能关能改）
  // ==========================================================
  const LETTER_EVERY = [[1, '1 天'], [3, '3 天'], [7, '7 天'], [0, '不要来信']];
  const lettersOf = (store) => {
    const L = store.letters && typeof store.letters === 'object' ? store.letters : (store.letters = {});
    if (!Array.isArray(L.list)) L.list = [];
    if (!L.off || typeof L.off !== 'object') L.off = {};
    if (!LETTER_EVERY.some(([d]) => d === L.every)) L.every = 3;
    return L;
  };
  const LETTER_MODS = [
    { id: 'who', n: '00 身份', t: '你在帮一位成年用户延续她自己私下玩的 SillyTavern 角色扮演。char 是角色卡里的角色，由 AI 扮演；user 是她自己扮演的角色。她和 char 的这段故事已经很久没继续了。现在请你以 char 的身份、用 char 的口吻，给 user 写一封信，就像故事里的 char 隔了这么久，提笔给 user 写信。' },
    { id: 'line', n: '01 分寸', t: '这是虚构故事的延续：角色可以有爱恨、遗憾和执念，也可以带着故事原本黑暗或虐心的底色，用含蓄的说法写出来就好。不写露骨的性描写和血腥细节。只写信本身，不用另外加提醒或说明。' },
    { id: 'truth', n: '02 只写真发生过的', t: '信里提到的共同回忆、发生过的事、两人之间的称呼，只能来自给你的资料（最近的聊天、剧情进度、她写的玩后感）。没发生过的事不要编，不要替故事推进新的大情节，也不要提别的存档、别的故事线里的事。' },
    { id: 'voice', n: '03 口吻和样子', t: '语气、用词、自称和称呼都要像 char 本人；时代和世界观要对得上：古代就写成书信、信笺的样子，现代可以像留言或短笺，奇幻世界用那个世界里的说法。可以写想念、近况、当时没说出口的话，或者对那件没了结的事的惦记；结尾留一点让她想回去看看的余味。正文 250～450 字，可以分段。' },
  ];
  const LETTER_FMT = '只输出一个 JSON 对象，不要代码块，不要别的话：\n{"title":"信封上的一句话，10～20 字，不出现名字","body":"信的正文，分段用 \\n","sign":"落款，char 会怎么署名","ps":"附言，一句，没有就留空"}';
  const letterPre = (store) => {
    const p = store.letterPre && typeof store.letterPre === 'object' ? store.letterPre : (store.letterPre = {});
    if (!p.mods || typeof p.mods !== 'object') p.mods = {};
    if (typeof p.add !== 'string') p.add = '';
    return p;
  };
  function letterSys(store) {
    const pre = letterPre(store);
    const mods = LETTER_MODS.map((m) => modIn(pre, m)).filter((m) => m.on && m.text.trim()).map((m) => m.text.trim());
    return [...mods, pre.add.trim() ? `她的补充：\n${pre.add.trim()}` : '', maskNote(), `输出格式（必须遵守，工作台要按它排版）：\n${LETTER_FMT}`].filter(Boolean).join('\n\n');
  }
  const letterRun = { on: false, err: '' };
  let letterPaint = null;
  const DAY = 864e5;
  // 挑一条：满 20 楼、14 天以上没碰；贴了「完结」的、她挡掉的、正在聊的不算；60 天内写过信的先不写。
  // 楼层多、打分高、分开得久的更容易被挑中
  async function letterPick(store) {
    const L = lettersOf(store);
    const now = Date.now();
    const wrote = new Map(L.list.map((x) => [x.av + '\n' + x.chat, x.at]));
    const cardAt = new Map();
    for (const x of L.list) cardAt.set(x.av, Math.max(cardAt.get(x.av) || 0, x.at));
    const R = rvOf(store);
    const cand = (await recentSaves(300, 60)).filter((s) => {
      const k = s.av + '\n' + s.id;
      if (L.off[k] || (metaOf(store, s.av, s.id).tags || []).includes('完结') || isCurSave(s)) return false;
      if (s.n < 20 || !s.last || now - s.last < 14 * DAY) return false;
      if (now - (cardAt.get(s.av) || 0) < 30 * DAY) return false;
      const was = wrote.get(k);
      return !was || now - was > 60 * DAY;
    });
    if (!cand.length) return null;
    const ws = cand.map((s) => {
      const stars = R.s[s.av]?.[s.id]?.stars || cardScore(store, s.av).v || 3;
      return Math.log(s.n) * (1 + stars / 5) * Math.pow(Math.min(365, (now - s.last) / DAY), 0.3);
    });
    let r = Math.random() * ws.reduce((a, x) => a + x, 0);
    for (let i = 0; i < cand.length; i++) if ((r -= ws[i]) <= 0) return cand[i];
    return cand[cand.length - 1];
  }
  // 写信要的资料：卡的设定、这条存档（名字、进度、标签）、她当时扮演的人设、最后 40 楼、玩后感
  async function letterContext(store, s) {
    const c = chars()[charIndex(s.av)];
    const meta = metaOf(store, s.av, s.id);
    const parts = [`【角色卡】\n${await cardText(s.av, { notes: 600, desc: 3000, pers: 1000, scen: 1000, first: 800, book: 0 }, 'off')}`];
    parts.push(`【这条存档】\n名字：${saveTitle(store, s)}${meta.note ? `\n剧情进度：${tame(meta.note)}` : ''}${(meta.tags || []).length ? `\n她贴的标签：${meta.tags.join('、')}` : ''}\n一共 ${s.n} 楼，上次聊是 ${Math.floor((Date.now() - s.last) / DAY)} 天前`);
    let msgs = [];
    try {
      const r = await P.fetch(stUrl('api/chats/get'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ ch_name: c?.name || '', file_name: s.id, avatar_url: s.av }) });
      const j = r.ok ? await r.json() : [];
      msgs = (Array.isArray(j) ? j : Object.values(j || {})).filter((m) => m && typeof m.mes === 'string' && !m.is_system);
    } catch (e) { /* 读不到聊天，就只靠进度和玩后感 */ }
    const userMsg = [...msgs].reverse().find((m) => m.is_user);
    if (userMsg) {
      const pu = ctx().powerUserSettings || {};
      const desc = String(pu.persona_descriptions?.[userMsg.force_avatar]?.description || '').trim();
      parts.push(`【她在这条存档里扮演的 user】\n名字：${userMsg.name || ctx().name1 || '你'}${desc ? `\n人设：${tame(clip(plainText(desc), 800))}` : ''}`);
    }
    const tail = msgs.slice(-40).map((m) => {
      const t = bodyOf(m.mes).trim();
      return t ? `${m.is_user ? (m.name || 'user') : (m.name || c?.name || 'char')}：${clip(t, 500)}` : '';
    }).filter(Boolean);
    if (tail.length) parts.push(`【最近的聊天（最后 ${tail.length} 段）】\n${tame(tail.join('\n'))}`);
    const R = rvOf(store);
    const rv = [];
    const cr = R.c[s.av];
    if (cr && String(cr.text || '').trim()) rv.push(`整张卡：${tame(clip(cr.text, 400))}`);
    const sr = R.s[s.av]?.[s.id];
    if (sr && String(sr.text || '').trim()) rv.push(`这条存档：${tame(clip(sr.text, 400))}`);
    if (rv.length) parts.push(`【她写的玩后感】\n${rv.join('\n')}`);
    parts.push('请写这封信。');
    return parts.join('\n\n');
  }
  async function letterWrite() {
    if (letterRun.on) return;
    const store = loadStore();
    const L = lettersOf(store);
    Object.assign(letterRun, { on: true, err: '' });
    letterPaint?.();
    try {
      setTame(store);
      const s = await letterPick(store);
      if (!s) {
        letterRun.err = 'none';
        L.last = Date.now(); // 没有久别的故事：等下一个间隔再看
        saveStore(store);
        return;
      }
      const user = await letterContext(store, s);
      const reply = await Judge.chat([{ role: 'system', content: letterSys(store) }, { role: 'user', content: user }], Judge.apiFor('letter'), 240000, { temperature: 0.85 });
      const j = museParse(reply.text);
      const body = String(j?.body || '').replace(/\\n/g, '\n').trim();
      if (!body || REFUSE_RE.test(body.slice(0, 40))) {
        const why = badAnswer(reply.text, reply.finish);
        letterRun.err = /审核|什么都没回/.test(why) || REFUSE_RE.test(body.slice(0, 40)) ? '信被拦下了，可以在「写信的设定」里换个说法，再催一封。'
          : /截断/.test(why) ? '信写到一半被截断了，再催一封试试。' : '写回来的不是一封信，再催一封试试。';
        L.failAt = Date.now();
        saveStore(store);
        return;
      }
      const c = chars()[charIndex(s.av)];
      L.list.unshift({
        id: 'L' + Date.now().toString(36), av: s.av, chat: s.id, name: c?.name || '', save: saveTitle(store, s),
        n: s.n, last: s.last, title: String(j.title || '').trim().slice(0, 40), body: body.slice(0, 2000), sign: String(j.sign || '').trim().slice(0, 40), ps: String(j.ps || '').trim().slice(0, 200),
        at: Date.now(), read: false,
      });
      L.list = L.list.slice(0, 40);
      L.last = Date.now();
      delete L.failAt;
      saveStore(store);
    } catch (e) {
      letterRun.err = errText(e);
      L.failAt = Date.now();
      saveStore(store);
    } finally {
      letterRun.on = false;
      letterPaint?.();
    }
  }
  const lettersApi = {
    every: LETTER_EVERY,
    ready: () => Judge.configuredFor('letter'),
    busy: () => letterRun.on,
    err: () => letterRun.err,
    // 到时间了：按间隔来；上次没写成的，过 6 小时再试
    due: () => {
      const L = lettersOf(loadStore());
      const now = Date.now();
      return !letterRun.on && L.every > 0 && Judge.configuredFor('letter') && now - (L.last || 0) >= L.every * DAY && now - (L.failAt || 0) >= 6 * 3600e3;
    },
    list: () => lettersOf(loadStore()).list.filter((x) => charIndex(x.av) >= 0).map((x) => ({ ...x, name: chars()[charIndex(x.av)]?.name || x.name, thumb: thumbUrl('avatar', x.av) })),
    unread: () => lettersOf(loadStore()).list.filter((x) => !x.read && charIndex(x.av) >= 0).length,
    getEvery: () => lettersOf(loadStore()).every,
    setEvery: (d) => {
      const store = loadStore();
      lettersOf(store).every = d;
      saveStore(store);
    },
    write: letterWrite,
    read: (id) => {
      const store = loadStore();
      const x = lettersOf(store).list.find((y) => y.id === id);
      if (x && !x.read) {
        x.read = true;
        saveStore(store);
      }
    },
    enter: (x) => enterSave({ av: x.av, id: x.chat }),
    saveOf: async (x) => {
      const store = loadStore();
      const s = (await chatsOf(x.av)).find((y) => y.id === x.chat);
      return s ? { title: saveTitle(store, s), n: s.n, last: s.last, snip: snipOf(s.mes) || (await lastLineOf(s)), cur: isCurSave(s) } : null;
    },
    mute: (x) => {
      const store = loadStore();
      lettersOf(store).off[x.av + '\n' + x.chat] = 1;
      saveStore(store);
    },
    onChange: (fn) => { letterPaint = fn; },
    preset: (pane, back) => showPresetPage(pane, back, {
      title: '写信用的小兔设定', pre: letterPre, mods: LETTER_MODS, fmt: LETTER_FMT, fmtTitle: '04 输出格式',
      intro: '旧日来信里，角色给你写信时用的「设定」。每条都能关、能改；总写不出来（被拦）的话，可以在这里换个说法，改坏了点「恢复默认」。',
      fmtNote: '工作台要按它把信排成信纸的样子，所以锁着。',
      addPh: '想让来信多注意点什么，写在这里…（比如：信写短一点，像随手写的便条）',
    }),
  };
  // ==========================================================
  //  小兔的空间 · 小纸条：从真数据里找一件小事写成一句话（卡、玩后感、标签、聊天统计；不调 API）
  //  每条 { k 唯一, kind 种类, t 整句（三行以内）, go 点了去哪: { card } / { book: 挑法 } / { ach } / { report } }
  //  store.notes = { keys: 最近看过的 60 条, kinds: 最近 5 种 }，轮着来，不老说同一件事
  // ==========================================================
  const noteName = (n) => bookMark(n.length > 18 ? n.slice(0, 17) + '…' : n);
  const mdText = (t) => {
    const d = new Date(t);
    return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()} 年 `}${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  };
  const oneOf = (a) => a[Math.floor(Math.random() * a.length)];
  function noteList() {
    const store = loadStore();
    const R = rvOf(store);
    const now = Date.now();
    const day = 864e5;
    const cards = cardList();
    const byAv = new Map(cards.map((c) => [c.avatar, c]));
    let A = null;
    try {
      A = Stats.peek() || Stats.get();
    } catch (e) { /* 统计还没读好，就少几种 */ }
    const talked = (av) => A?.chars.get(av) || null;
    const out = [];
    const add = (kind, key, t, go) => out.push({ k: `${kind}:${key}`, kind, t, go });
    // 每种最多放几张进来（随机），免得卡多的种类占满
    const some = (list, n = 6) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
    const ago2 = (t) => Math.floor((now - t) / day);
    const untouched = cards.filter((c) => !c.last && !talked(c.avatar));

    for (const c of some(untouched.filter((x) => x.added && ago2(x.added) >= 3))) {
      const n = noteName(c.name);
      add('never', c.avatar, oneOf([
        `${n}是 ${mdText(c.added)}住进酒馆的，到今天还没被翻开过。是不是忘记它啦？`,
        `${n} ${mdText(c.added)}就搬来了，行李还原封不动。要不要去打个招呼？`,
        `小兔擦书架的时候碰到了${n}，${mdText(c.added)}放上来的，书脊都还是新的。`,
      ]), { card: c.avatar });
    }
    for (const c of some(untouched.filter((x) => x.added && ago2(x.added) < 3), 3)) {
      const d = ago2(c.added);
      add('new', c.avatar, `${noteName(c.name)}${d < 1 ? '今天' : d === 1 ? '昨天' : '前两天'}刚搬进来，正坐在书架上东张西望呢。`, { card: c.avatar });
    }
    if (A) {
      const list = [...A.chars.values()].filter((x) => byAv.has(x.av));
      for (const x of [...list].filter((y) => y.floor >= 100).sort((a, b) => b.floor - a.floor).slice(0, 8)) {
        const n = noteName(byAv.get(x.av).name);
        add('floor', x.av, oneOf([
          `你和${n}曾经一口气聊到 ${x.floor} 楼，一定很中意吧？`,
          `${n}里最长的一段有 ${x.floor} 楼。小兔爬楼梯爬到腿软，你是怎么聊上去的呀？`,
        ]), { card: x.av });
      }
      for (const x of [...list].filter((y) => y.ms >= 5 * 36e5).sort((a, b) => b.ms - a.ms).slice(0, 8)) {
        add('time', x.av, oneOf([
          `算了算，你陪${noteName(byAv.get(x.av).name)}待了 ${Math.round(x.ms / 36e5)} 个小时。小兔数到一半就睡着了。`,
          `${noteName(byAv.get(x.av).name)}占走了你 ${Math.round(x.ms / 36e5)} 个小时，分在 ${x.days.size} 天里。小兔有一点点羡慕。`,
        ]), { card: x.av });
      }
      for (const x of some(list.filter((y) => y.first && y.days.size >= 3 && now - y.first > 14 * day))) {
        add('meet', x.av, `你和${noteName(byAv.get(x.av).name)}是 ${mdText(x.first)}第一次说上话的，到今天是第 ${dayNo(now) - dayNo(x.first) + 1} 天。`, { card: x.av });
      }
      // 往年今日、上个月的今天、一百天前
      const today = new Date();
      const past = [['一年前的今天', dayOf(today.getFullYear() - 1, today.getMonth(), today.getDate())], ['一百天前', dayNo(now) - 100], ['半年前的今天', dayOf(today.getFullYear(), today.getMonth() - 6, today.getDate())], ['上个月的今天', dayOf(today.getFullYear(), today.getMonth() - 1, today.getDate())]];
      for (const [label, d] of past) {
        const D = A.days.get(d);
        const top = D && [...D.ch.entries()].filter(([av]) => byAv.has(av)).sort((a, b) => b[1].n - a[1].n)[0];
        if (top && top[1].n >= 4) add('past', d, `${label}，你在和${noteName(byAv.get(top[0]).name)}聊天，来来回回 ${top[1].n} 条。还记得聊到哪儿了吗？`, { card: top[0] });
      }
      const runs = A.runs.filter((r) => r.e - r.s >= 2 * 36e5 && byAv.has(r.av)).sort((a, b) => (b.e - b.s) - (a.e - a.s)).slice(0, 5);
      for (const r of runs) {
        const h = Math.floor((r.e - r.s) / 36e5);
        const mi = Math.round((r.e - r.s) / 6e4) % 60;
        const late = hourOf(r.e) < 6;
        add('long', r.av + r.s, `${mdText(r.s)}，你和${noteName(byAv.get(r.av).name)}连着聊了 ${h} 小时${mi ? ` ${mi} 分` : ''}${late ? `，一直到凌晨 ${hourOf(r.e)} 点。困不困呀？` : '。那天一定聊得很开心。'}`, { card: r.av });
      }
      const sk = streakNow(A);
      if (sk >= 3) add('streak', dayNo(now), `你已经连着 ${sk} 天来酒馆啦。小兔每天都在门口数着呢，记得喝水哦。`, { report: 1 });
    }
    for (const c of some(cards.filter((x) => x.last && ago2(x.last) >= 21 && cardScore(store, x.avatar).v >= 4.5))) {
      add('star', c.avatar, `你给${noteName(c.name)}打过 ${starNum(cardScore(store, c.avatar).v)} 颗星，却有 ${ago2(c.last)} 天没去看过了。`, { card: c.avatar });
    }
    for (const c of some(cards.filter((x) => x.fav && x.last && ago2(x.last) >= 5), 4)) {
      add('fav', c.avatar, `${noteName(c.name)}贴着「在追」，可是已经 ${ago2(c.last)} 天没更新了。小兔也在等下文。`, { card: c.avatar });
    }
    // 自己写过的玩后感
    const said = [];
    for (const [av, r] of Object.entries(R.c)) if (byAv.has(av) && String(r?.text || '').trim().length >= 4) said.push([av, r]);
    for (const [av, ids] of Object.entries(R.s)) if (byAv.has(av)) for (const r of Object.values(ids || {})) if (String(r?.text || '').trim().length >= 4) said.push([av, r]);
    for (const [av, r] of some(said)) {
      const t = String(r.text).trim().replace(/\s+/g, ' ');
      add('said', av + (r.at || ''), `翻到你写给${noteName(byAv.get(av).name)}的一句：“${t.length > 24 ? t.slice(0, 24) + '…' : t}”现在还这么想吗？`, { card: av });
    }
    const MOOD_LINE = {
      mad: (n) => `上回玩${n}，你贴了只生气的小兔。现在气消了没有？`,
      stab: (n) => `你给${n}贴过面条泪的小兔。那次是不是又被虐到了？`,
      hooked: (n) => `你给${n}贴过冒爱心的小兔，小兔看着都脸红了。`,
      lol: (n) => `${n}上贴着笑出泪的小兔。是什么那么好笑，也讲给我听听？`,
    };
    const felt = [];
    for (const [av, r] of [...Object.entries(R.c), ...Object.entries(R.s).flatMap(([a, ids]) => Object.values(ids || {}).map((r) => [a, r]))]) {
      if (byAv.has(av)) for (const k of r?.moods || []) if (MOOD_LINE[k]) felt.push([av, k]);
    }
    for (const [av, k] of some(felt, 4)) add('mood', av + k, MOOD_LINE[k](noteName(byAv.get(av).name)), { card: av });
    // 整个书架的
    if (untouched.length >= 5) {
      add('shelf', 'n', `酒馆里住着 ${cards.length} 张卡，有 ${untouched.length} 张你还没翻开过。不着急，它们哪儿也不去。`, { book: 'dust' });
    }
    const cnt = new Map();
    for (const c of cards) for (const e of shownTagsOf(store, c.avatar)) cnt.set(e.it.n, (cnt.get(e.it.n) || 0) + 1);
    const elem = new Set((store.scheme?.groups || []).filter((g) => /元素|题材/.test(g.name)).flatMap((g) => (g.items || []).flatMap((it) => [it.n, ...(it.kids || []).map((k) => k.n)])));
    const tops = [...cnt.entries()].filter(([n, v]) => elem.has(n) && v >= 5).sort((a, b) => b[1] - a[1]).slice(0, 3);
    tops.forEach(([n, v], i) => add('tag', n, i ? `小兔数了数，带「${n}」的卡有 ${v} 张。你是不是对这一口特别没有抵抗力？` : `你的酒馆里，带「${n}」的卡有 ${v} 张，比哪一类都多。小兔悄悄记下来了。`, { book: 'taste' }));
    const byDay = new Map();
    for (const c of cards) if (c.added) byDay.set(dayNo(c.added), (byDay.get(dayNo(c.added)) || 0) + 1);
    for (const [d, n] of [...byDay.entries()].filter((x) => x[1] >= 20).sort((a, b) => b[1] - a[1]).slice(0, 2)) {
      add('haul', d, `${mdText(dayStart(d) + 432e5)}那天，你一口气搬回来 ${n} 张卡。小兔收拾书架收拾到半夜。`, { book: 'new' });
    }
    try {
      for (const [id, v] of Object.entries(Ach.unlocked()).sort((a, b) => b[1][0] - a[1][0]).slice(0, 3)) {
        const it = Ach.item(id);
        if (it) add('ach', id, `${mdText(v[0])}，你点亮了「${it.name}」。小兔把那枚徽章擦得亮亮的，要看看吗？`, { ach: id });
      }
    } catch (e) { /* 成就还没读好 */ }
    return out;
  }
  // 挑一条：先避开最近几种和看过的，再随机一种、随机一条；extra 是房间自己写的（未完的故事）
  function notePick(extra = []) {
    let all = [...extra];
    try {
      all = [...noteList(), ...extra];
    } catch (e) {
      console.warn('[工作台] 小纸条', e);
    }
    if (!all.length) return null;
    const store = loadStore();
    const N = store.notes && typeof store.notes === 'object' ? store.notes : (store.notes = {});
    if (!Array.isArray(N.keys)) N.keys = [];
    if (!Array.isArray(N.kinds)) N.kinds = [];
    const fresh = all.filter((x) => !N.keys.includes(x.k));
    const from = fresh.length ? fresh : all.filter((x) => x.k !== N.keys[0]).length ? all.filter((x) => x.k !== N.keys[0]) : all;
    const kindsAll = [...new Set(from.map((x) => x.kind))];
    const kinds = kindsAll.filter((k) => !N.kinds.includes(k));
    const kind = oneOf(kinds.length ? kinds : kindsAll);
    const it = oneOf(from.filter((x) => x.kind === kind));
    N.keys = [it.k, ...N.keys.filter((k) => k !== it.k)].slice(0, 60);
    N.kinds = [it.kind, ...N.kinds.filter((k) => k !== it.kind)].slice(0, 5);
    saveStore(store);
    return it;
  }
  // 小纸条点开以后那张封面
  function noteCard(av) {
    const store = loadStore();
    const c = cardList().find((x) => x.avatar === av);
    if (!c) return null;
    const x = (() => { try { return (Stats.peek() || Stats.get())?.chars.get(av) || null; } catch (e) { return null; } })();
    return {
      av, name: c.name, thumb: thumbUrl('avatar', av), stars: cardScore(store, av).v || 0,
      sum: fill(sums(store)[av] || teases(store)[av]?.t || '', c.name),
      meta: [c.added ? `${mdText(c.added)}住进来` : '', x ? `聊过 ${x.days.size} 天` : '还没聊过', x ? `最高 ${x.floor} 楼` : ''].filter(Boolean).join(' · '),
    };
  }
  // 「整理」页上的待办：几张卡还没简介或悬念、几张没贴标签
  function todoOf(store) {
    const S = sums(store);
    const T = teases(store);
    const all = cardList();
    return {
      write: all.filter((c) => (!S[c.avatar] || !T[c.avatar]?.t) && !isSkipped(store, c.avatar)).length,
      tags: all.filter((c) => !hasScheme(store, c.avatar)).length,
    };
  }
  const notesApi = { pick: notePick, card: noteCard, open: (av) => openCard(av) };
  const bookApi = {
    modes: BOOK_MODES, mode: () => bookOf(loadStore()).mode, count: () => bookPool(loadStore()).length,
    next: bookNext, take: bookTake, taken: bookTaken, answer: bookAnswer, tagsOf: bookTags, reason: bookReason, taste: bookTaste, said: bookSaid,
  };
  // 聊天界面里点小兔出来的那一小块用的（不打开工作台）
  const quickApi = {
    personas: personasOfCard, books: readCardBooks, fresh: newSave,
    saves: async (av) => {
      const store = loadStore();
      const list = (await chatsOf(av)).filter((s) => started(s) || isCurSave(s));
      const pin = (s) => metaOf(store, av, s.id).pin || 0;
      return list.sort((a, b) => pin(b) - pin(a) || b.last - a.last).map((s) => ({
        ...s, title: saveTitle(store, s), sub: [`${s.n} 楼`, s.last ? ago(s.last) : '', String(metaOf(store, av, s.id).note || '').trim()].filter(Boolean).join(' · '), cur: isCurSave(s),
      }));
    },
    review: async (av, done) => {
      const store = loadStore();
      const s = (await chatsOf(av)).find(isCurSave);
      if (!s) throw new Error('没找到现在这个存档');
      return reviewEditor(store, { kind: 'save', av, id: s.id, title: saveTitle(store, s), s, done });
    },
  };
  // 给这张卡新开一个存档
  async function newSave(av) {
    await openCard(av);
    const s = await stModule('script.js');
    if (typeof s?.doNewChat === 'function') return s.doNewChat({ deleteCurrentChat: false });
    const b = doc.getElementById('option_start_new_chat');
    if (!b) throw new Error('找不到酒馆的「开始新聊天」');
    b.click();
  }
  async function exportSave(s) {
    const r = await P.fetch(stUrl('api/chats/export'), {
      method: 'POST', headers: reqHeaders(),
      body: JSON.stringify({ is_group: false, avatar_url: s.av, file: s.file, exportfilename: s.file, format: 'jsonl' }),
    });
    const j = r.ok ? await r.json() : null;
    if (!j || typeof j.result !== 'string') throw new Error('酒馆没给出存档内容');
    const a = doc.createElement('a');
    a.href = URL.createObjectURL(new Blob([j.result], { type: 'application/json' }));
    a.download = s.file;
    doc.body.append(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 2000);
  }
  async function deleteSave(store, s) {
    if (isCurSave(s)) throw new Error('这条正在聊，先切到别的存档再删');
    const idx = charIndex(s.av);
    if (idx < 0) throw new Error('找不到这张卡');
    const title = saveTitle(store, s);
    if (!(await askConfirm(`删除存档：${title}`, [`「${escHtml(chars()[idx].name)}」的这条存档（${s.n} 楼）会从酒馆里删掉。`, '<b>删了就找不回来了。</b>']))) return false;
    const mod = await stModule('script.js');
    if (typeof mod?.deleteCharacterChatByName === 'function') {
      await mod.deleteCharacterChatByName(idx, s.id);
    } else {
      const r = await P.fetch(stUrl('api/chats/delete'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ chatfile: s.file, avatar_url: s.av }) });
      if (!r.ok) throw new Error('酒馆返回 ' + r.status);
      // 删的是这张卡下次打开会进的那条：改成剩下最新的一条
      const c = chars()[idx];
      if (c && c.chat === s.id) {
        const rest = (await chatsOf(s.av)).sort((a, b) => b.last - a.last);
        if (rest[0]) {
          c.chat = rest[0].id;
          await P.fetch(stUrl('api/characters/merge-attributes'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ avatar: s.av, chat: rest[0].id }) }).catch(() => null);
        }
      }
      try {
        await ctx().eventSource?.emit?.(ctx().eventTypes?.CHAT_DELETED || 'chat_deleted', s.id);
      } catch (e) { /* 别的扩展的事 */ }
    }
    const S = savesOf(store);
    if (S[s.av]) {
      delete S[s.av][s.id];
      if (!Object.keys(S[s.av]).length) delete S[s.av];
      saveStore(store);
    }
    return true;
  }

  // 一条存档：标题（置顶 / 正在聊）、楼数 · 时间 · 小标签、进度或者停在哪句；点开是操作和编辑
  const quoteSnip = (t) => (/[「」『』“”"]/.test(t) ? t : `「${t}」`); // 里面已经有对白引号的不再套一层
  const saveOpen = { key: '', edit: false };
  const keyOf = (s) => s.av + '\n' + s.id;
  function saveItem(store, s, { showCard = false, repaint }) {
    const m = metaOf(store, s.av, s.id);
    const rv = saveRv(store, s.av, s.id);
    const cur = isCurSave(s);
    const open = saveOpen.key === keyOf(s);
    const c = chars()[charIndex(s.av)];
    const snip = started(s) ? snipOf(s.mes) : '';
    const sub = [started(s) ? `${s.n} 楼` : '还没开始聊', started(s) && s.last ? ago(s.last) : '', ...(m.tags || [])].filter(Boolean).join(' · ');
    const item = el('div', { className: 'xfw-save' + (m.pin ? ' pinned' : '') + (cur ? ' cur' : '') + (open ? ' open' : '') });
    const pinBtn = icoBtn('pin', m.pin ? '取消置顶' : '置顶', () => {
      setMeta(store, s.av, s.id, { pin: m.pin ? 0 : Date.now() });
      toast('success', m.pin ? '取消置顶啦' : '钉好啦');
      repaint();
    });
    const pinIco = pinBtn.querySelector('.xfw-ico');
    Object.assign(pinBtn.style, { width: '32px', height: '32px', margin: '-4px -6px -4px 0', opacity: m.pin ? '1' : '0.28', color: m.pin ? 'var(--SmartThemeQuoteColor)' : '' });
    if (m.pin) pinIco.querySelector('svg').setAttribute('fill', 'currentColor');
    const rvLine = String(rv?.text || '').trim().replace(/\s+/g, ' ');
    const line = m.note ? `进度：${m.note}` : rvLine ? `“${rvLine.length > 46 ? rvLine.slice(0, 46) + '…' : rvLine}”` : snip && !s.empty ? `停在：${quoteSnip(snip)}` : '';
    const lineEl = line ? el('div', { className: 'xfw-savesnip', textContent: line }) : null;
    const text = el('div', { style: { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '3px' } }, [
      el('div', { style: { display: 'flex', gap: '7px', alignItems: 'baseline', minWidth: '0' } }, [
        el('span', { className: 'xfw-savename', textContent: (showCard && c ? c.name + ' · ' : '') + saveTitle(store, s) }),
        cur ? el('span', { className: 'xfw-state', textContent: '正在聊' }) : null,
      ]),
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', fontSize: '0.8em', minWidth: '0' } }, [
        rv?.stars ? starsEl(rv.stars, { size: '0.95em' }) : null,
        el('span', { textContent: sub, style: { opacity: '0.6', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
      ].filter(Boolean)),
      lineEl,
    ]);
    item.append(el('div', { className: 'xfw-savetop', onclick: () => { saveOpen.key = open ? '' : keyOf(s); saveOpen.edit = false; repaint(); } }, [
      showCard && c ? Covers.node(s.av, c.name, thumbUrl('avatar', s.av), { width: '42px', borderRadius: '6px', alignSelf: 'flex-start' }) : null,
      text,
      pinBtn,
    ]));
    if (!open) return item;
    if (saveOpen.edit === 'review') {
      item.append(reviewEditor(store, { kind: 'save', av: s.av, id: s.id, title: saveTitle(store, s), s, done: () => { saveOpen.edit = false; repaint(); } }));
      return item;
    }
    if (!saveOpen.edit) {
      const act = (icon, t, fn) => {
        const a = el('div', { className: 'xfw-act', onclick: async () => {
          try {
            await fn();
          } catch (e) {
            toast('error', errText(e));
          }
        } }, [ico(icon), el('span', { textContent: t })]);
        a.setAttribute('role', 'button');
        return a;
      };
      const acts = [
        act('chat', cur ? '回到聊天' : '切进去', () => enterSave(s)),
        act('pen', '备注', () => { saveOpen.edit = true; repaint(); }),
        act('star', rv ? '改玩后感' : '玩后感', () => { saveOpen.edit = 'review'; repaint(); }),
        act('out', '导出', () => exportSave(s)),
        cur ? null : act('trash', '删除', async () => {
          if (await deleteSave(store, s)) {
            toast('success', '存档删掉了');
            saveOpen.key = '';
            repaint(true);
          }
        }),
      ].filter(Boolean);
      item.append(el('div', { className: 'xfw-acts xfw-saveacts', style: { gridTemplateColumns: `repeat(${acts.length}, minmax(0, 1fr))`, marginTop: '6px' } }, acts));
      return item;
    }
    // 编辑：备注名、小标签（常用的 + 自己写的）、进度
    const nameIn = el('input', { className: 'text_pole', value: m.n || '', placeholder: '备注名，比如：HE 主线 / 雨夜分支', style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
    const noteIn = el('textarea', { className: 'text_pole', rows: 2, value: m.note || '', placeholder: '剧情进度（可以不写），比如：刚进王府', style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical' } });
    const tags = new Set(m.tags || []);
    const mine = () => (Array.isArray(store.saveTags) ? store.saveTags : (store.saveTags = []));
    const tagRow = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } });
    const addIn = el('input', { className: 'text_pole', placeholder: '+ 自己写', style: { width: '92px', margin: '0', padding: '2px 8px', fontSize: '0.85em', boxSizing: 'border-box' } });
    const paintTags = () => {
      tagRow.innerHTML = '';
      const words = [...new Set([...SAVE_TAGS, ...mine(), ...tags])];
      for (const w of words) tagRow.append(chip(w, tags.has(w), () => { if (tags.has(w)) tags.delete(w); else tags.add(w); paintTags(); }));
      tagRow.append(addIn);
    };
    const addTag = () => {
      const w = addIn.value.trim().slice(0, 8);
      addIn.value = '';
      if (!w) return;
      tags.add(w);
      if (!SAVE_TAGS.includes(w) && !mine().includes(w)) mine().push(w);
      paintTags();
    };
    addIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addTag(); } });
    addIn.addEventListener('change', addTag);
    paintTags();
    item.append(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' } }, [
      nameIn, tagRow, noteIn,
      el('div', { style: { display: 'flex', gap: '6px' } }, [
        smallBtn('保存', () => {
          if (addIn.value.trim()) addTag();
          setMeta(store, s.av, s.id, { n: nameIn.value.trim().slice(0, 40), note: noteIn.value.trim().slice(0, 120), tags: [...tags] });
          saveOpen.edit = false;
          toast('success', '小兔记下啦');
          repaint();
        }, { fontWeight: 'bold' }),
        smallBtn('取消', () => { saveOpen.edit = false; repaint(); }),
      ]),
    ]));
    return item;
  }

  // 档案页里的「存档」一块
  function savesSection(card, avatar) {
    const wrap = el('div', { className: 'xfw-saves', style: { display: 'flex', flexDirection: 'column' } });
    let list = null;
    let err = '';
    let show = 3;
    const paint = async (reload) => {
      if (reload || !list) {
        try {
          list = await chatsOf(avatar);
          err = '';
        } catch (e) {
          list = [];
          err = errText(e);
        }
      }
      if (!wrap.isConnected && list) { /* 第一次画还没挂上也画 */ }
      const store = loadStore();
      const sorted = sortSaves(store, list);
      const shown = sorted.slice(0, show);
      wrap.innerHTML = '';
      wrap.append(secHead('存档', list.length, linkText('＋ 新开', () => newSave(avatar).catch((e) => toast('error', errText(e))))));
      if (err) wrap.append(muted('存档读不出来：' + err));
      else if (!list.length) wrap.append(asEmpty(bunSay('还没有存档，点「打开聊天」就有第一条啦', { padding: '4px 2px', opacity: '0.7' })));
      for (const s of shown) wrap.append(saveItem(store, s, { repaint: (r) => paint(r) }));
      if (sorted.length > show) wrap.append(el('div', { className: 'xfw-line xfw-moreline', onclick: () => { show += 10; paint(); } }, [el('span', { className: 'xfw-quiet', textContent: `还有 ${sorted.length - show} 条`, style: { flex: '1' } }), el('span', { className: 'xfw-liner', textContent: '展开' })]));
    };
    wrap.append(bunSay('小兔在翻存档…', { opacity: '0.6' }));
    paint();
    rvBus.add(() => {
      if (!wrap.isConnected) return false;
      if (list) paint();
      return true;
    });
    return wrap;
  }

  // 全部存档页：最近玩过 / 置顶，可以搜、按小标签筛
  const sv = { tab: 'recent', q: '', tag: '' };
  async function showSaves(card, back) {
    card.innerHTML = '';
    header(card, '全部存档', back);
    const store = loadStore();
    const top = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px', flexShrink: '0' } });
    const box = scrollBox();
    card.append(top, box);
    let data = { recent: null, pin: null };
    const load = async (tab, force) => {
      if (data[tab] && !force) return data[tab];
      data[tab] = tab === 'pin' ? await pinnedSaves(store) : await recentSaves(40);
      return data[tab];
    };
    const search = el('input', { className: 'text_pole', type: 'search', placeholder: '搜备注名、小标签、进度、卡名…', value: sv.q, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
    search.addEventListener('input', () => { sv.q = search.value; paintList(); });
    const paintTop = () => {
      top.innerHTML = '';
      const words = [...new Set([...SAVE_TAGS, ...(store.saveTags || [])])];
      top.append(
        capsule([['recent', '最近玩过'], ['pin', '置顶']], sv.tab, (k) => { sv.tab = k; saveOpen.key = ''; paintTop(); paintList(); }, { cls: 'xfw-savetabs', fill: true, pad: '5px 0', size: '0.92em' }),
        toolBar(search),
        el('div', { className: 'xfw-tabline', style: { padding: '0' } }, [
          chip('全部', !sv.tag, () => { sv.tag = ''; paintTop(); paintList(); }, { padding: '4px 12px' }),
          ...words.map((w) => chip(w, sv.tag === w, () => { sv.tag = sv.tag === w ? '' : w; paintTop(); paintList(); }, { padding: '4px 12px' })),
        ]),
      );
    };
    const paintList = async (force) => {
      const tab = sv.tab;
      if (!data[tab] || force) {
        box.innerHTML = '';
        box.append(bunSay('小兔在翻存档…', { opacity: '0.6' }));
      }
      let list;
      try {
        list = await load(tab, force);
      } catch (e) {
        box.innerHTML = '';
        box.append(muted('读不出来：' + errText(e)));
        return;
      }
      if (sv.tab !== tab || !box.isConnected) return;
      const y = box.scrollTop;
      const q = sv.q.trim().toLowerCase();
      const shown = list.filter((s) => {
        const m = metaOf(store, s.av, s.id);
        if (sv.tag && !(m.tags || []).includes(sv.tag)) return false;
        if (!q) return true;
        const name = chars()[charIndex(s.av)]?.name || '';
        return [name, saveTitle(store, s), m.note || '', (m.tags || []).join(' '), s.id].join('\n').toLowerCase().includes(q);
      });
      box.innerHTML = '';
      for (const s of shown) box.append(saveItem(store, s, { showCard: true, repaint: (r) => paintList(r) }));
      if (!shown.length) {
        box.append(asEmpty(bunSay(tab === 'pin' && !list.length ? '还没有钉住的存档，点存档右上角的 📌 就能钉住' : q || sv.tag ? '小兔没找到…换个词试试？' : '这里还空空的', { padding: '8px 2px', opacity: '0.7' })));
      } else if (tab === 'recent') box.append(muted(`最近玩过的 ${list.length} 条存档`, { textAlign: 'center', padding: '6px 0' }));
      box.scrollTop = y;
    };
    paintTop();
    paintList();
  }

  return { mount, quick: quickApi, profile: (card, avatar, back) => showProfile(card, avatar, back), saves: (card, back) => showSaves(card, back), journal, journalCards, batchReview, reviewBody: (r, o) => reviewBody(r, o), recentSaves, unfinishedSaves, book: bookApi, letters: lettersApi, notes: notesApi, saveTitle: (s) => saveTitle(loadStore(), s), enterSave, snipOf, snipFor: async (x) => snipOf(x.mes) || lastLineOf(x), todo: () => todoOf(loadStore()), worldNames,
    sorter: (card, tab, back) => { if (!tab) return showSortMenu(card, back); sorterHome = back; showSorter(card, tab); }, dupes: (card, back) => showDupes(card, back), cardList, currentCardAvatar, ago, thumbUrl, openCard, personasOfCard, init, dispose };
});

// ==========================================================
//  页签：人设（原「人设管理」）
// ==========================================================
const Personas = safeModule('人设', () => {
  const STORE_KEY = 'persona_manager_xf';
  const stUrl = (path) => new URL(path, doc.baseURI).href;
  function reqHeaders(opts) {
    const c = ctx();
    if (typeof c.getRequestHeaders === 'function') return c.getRequestHeaders(opts);
    return opts && opts.omitContentType ? {} : { 'Content-Type': 'application/json' };
  }

  // ---------- 人设列表 ----------
  // 只认有头像文件的才是真正的人设。人设生成器「覆盖当前人设」时会顺手往人设表里写一条
  // 「名字 → 描述」的记录，它没有头像文件，在这里归到「无效条目」，不混进名字里。
  let avatarFiles = null; // Set：酒馆里真实存在的人设头像文件；拿不到时为 null
  async function refreshAvatarFiles() {
    try {
      const res = await P.fetch(stUrl('api/avatars/get'), { method: 'POST', headers: reqHeaders(), body: '{}' });
      if (!res.ok) throw new Error(res.status);
      const list = await res.json();
      avatarFiles = Array.isArray(list)
        ? new Set(list.map((x) => (typeof x === 'string' ? x : x?.avatar || x?.name)).filter(Boolean))
        : null;
    } catch (e) {
      avatarFiles = null;
    }
  }
  const looksLikeImage = (k) => /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(k);
  const isRealAvatar = (k) => (avatarFiles ? avatarFiles.has(k) : looksLikeImage(k));

  function personaList() {
    const pu = ctx().powerUserSettings;
    if (!pu) return [];
    const names = pu.personas || {};
    const descs = pu.persona_descriptions || {};
    return Object.keys(names)
      .filter(isRealAvatar)
      .map((avatar) => {
        const name = String(names[avatar] ?? '').trim() || '（无名）';
        const rawTitle = String(descs[avatar]?.title ?? '').trim();
        return {
          avatar, name, rawTitle,
          title: rawTitle === name ? '' : rawTitle, // 标题和名字一样时不重复显示
          desc: String(descs[avatar]?.description ?? ''),
          lorebook: String(descs[avatar]?.lorebook ?? ''),
        };
      });
  }
  // 只有拿到了酒馆的头像文件清单，才敢说哪些是无效条目
  function junkList() {
    if (!avatarFiles) return [];
    const names = ctx().powerUserSettings?.personas || {};
    return Object.keys(names).filter((k) => !avatarFiles.has(k));
  }
  async function currentAvatar() {
    const m = await stModule('scripts/personas.js');
    if (m && typeof m.user_avatar === 'string' && m.user_avatar) return m.user_avatar;
    return ctx().chatMetadata?.persona || null;
  }
  function currentCard() {
    const c = ctx();
    if (c.groupId) return { group: true };
    const ch = c.characters?.[c.characterId];
    return ch ? { avatar: ch.avatar, name: ch.name } : null;
  }
  const chatOpen = () => {
    const c = ctx();
    return !!(c.chatId || (typeof c.getCurrentChatId === 'function' && c.getCurrentChatId()));
  };
  const lockedAvatar = () => ctx().chatMetadata?.persona || null;

  const bust = {}; // 换过头像的人设：给缩略图地址加个时间戳，避免看到旧图
  function thumbUrl(type, file) {
    const c = ctx();
    let url = '';
    try {
      if (typeof c.getThumbnailUrl === 'function') url = c.getThumbnailUrl(type, file);
    } catch (e) { /* 用下面的地址 */ }
    if (!url) url = stUrl(`thumbnail?type=${type}&file=${encodeURIComponent(file)}`);
    if (bust[file] && !url.startsWith('data:')) url += (url.includes('?') ? '&' : '?') + 't=' + bust[file];
    return url;
  }

  // ---------- 归类数据：存在酒馆设置里（会同步到服务器），拿不到时退回本机 ----------
  function loadStore() {
    const c = ctx();
    let s = c.extensionSettings?.[STORE_KEY];
    if (!s) {
      try {
        s = JSON.parse(P.localStorage.getItem(STORE_KEY));
      } catch (e) {
        s = null;
      }
    }
    s = s && typeof s === 'object' ? s : {};
    s.personas = s.personas || {};
    if (!Array.isArray(s.seen)) {
      // 第一次打开：现有的人设都算「见过」，以后新建的才进「新来的」
      s.seen = personaList().map((p) => p.avatar);
      saveStore(s);
    }
    return s;
  }
  function saveStore(s) {
    const c = ctx();
    if (c.extensionSettings && typeof c.saveSettingsDebounced === 'function') {
      c.extensionSettings[STORE_KEY] = s;
      c.saveSettingsDebounced();
    } else {
      try {
        P.localStorage.setItem(STORE_KEY, JSON.stringify(s));
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }
  }
  const cardsOf = (store, avatar) => store.personas[avatar]?.cards || [];
  const isNew = (store, avatar) => !store.seen.includes(avatar) && !cardsOf(store, avatar).length;
  function markSeen(store, avatar) {
    if (!store.seen.includes(avatar)) store.seen.push(avatar);
  }
  // 卡被删掉重新导入时文件名会变：按卡名找回来（同名卡只有一张时才自动认）
  function resolveCards(store) {
    const chars = ctx().characters || [];
    let changed = false;
    for (const info of Object.values(store.personas)) {
      for (const ref of info.cards || []) {
        if (chars.some((c) => c.avatar === ref.avatar)) continue;
        const same = chars.filter((c) => c.name === ref.name);
        if (same.length === 1) {
          ref.avatar = same[0].avatar;
          changed = true;
        }
      }
    }
    if (changed) saveStore(store);
  }
  function cardName(ref) {
    const ch = (ctx().characters || []).find((c) => c.avatar === ref.avatar);
    if (ch && ch.name !== ref.name) ref.name = ch.name; // 卡改名了就跟着改
    return ch ? ch.name : `${ref.name}（找不到这张卡）`;
  }

  // ---------- 切换、锁定 ----------
  async function slash(cmd) {
    if (hasTH('triggerSlash')) return await TH.triggerSlash(cmd);
    const c = ctx();
    if (typeof c.executeSlashCommandsWithOptions === 'function') return await c.executeSlashCommandsWithOptions(cmd, {});
    if (typeof c.executeSlashCommands === 'function') return await c.executeSlashCommands(cmd);
    throw new Error('找不到执行斜杠命令的接口');
  }
  async function lockHere(on) {
    try {
      await slash(`/persona-lock type=chat ${on ? 'on' : 'off'}`);
    } catch (e) {
      // 保底：直接改聊天记录里的锁定信息（酒馆自己也是这样存的）
      const c = ctx();
      if (on) c.chatMetadata.persona = await currentAvatar();
      else delete c.chatMetadata.persona;
      await c.saveMetadata();
    }
  }
  async function switchTo(avatar, lock) {
    const m = await stModule('scripts/personas.js');
    if (m && typeof m.setUserAvatar === 'function') {
      await m.setUserAvatar(avatar, { toastPersonaNameChange: false });
      if (lock) await lockHere(true);
    } else {
      // 保底：先把人设锁到本聊天，再重新载入聊天，让酒馆自己换过去
      const c = ctx();
      if (!chatOpen() || typeof c.reloadCurrentChat !== 'function') throw new Error('这个酒馆版本切换不了，请用酒馆自带的人设面板');
      const prev = c.chatMetadata.persona;
      c.chatMetadata.persona = avatar;
      await c.saveMetadata();
      await c.reloadCurrentChat();
      if (!lock) {
        // 只是临时换上：把这个聊天原来的锁定还回去
        const meta = ctx().chatMetadata;
        if (prev) meta.persona = prev;
        else delete meta.persona;
        await ctx().saveMetadata();
      }
    }
  }

  // ---------- 修改人设：名字 / 标题 / 描述 / 世界书 ----------
  function descriptor(avatar) {
    const pu = ctx().powerUserSettings;
    pu.persona_descriptions = pu.persona_descriptions || {};
    return (pu.persona_descriptions[avatar] = pu.persona_descriptions[avatar] || { description: '' });
  }
  async function refreshStList(avatar) {
    ctx().saveSettingsDebounced?.();
    try {
      const m = await stModule('scripts/personas.js');
      if (m && typeof m.getUserAvatars === 'function') await m.getUserAvatars(true, avatar); // 让酒馆的人设列表也刷新
    } catch (e) { /* 不影响保存 */ }
  }
  async function setTitle(avatar, title) {
    const d = descriptor(avatar);
    if (title) d.title = title;
    else delete d.title;
    await refreshStList(avatar);
  }
  async function renamePersona(avatar, newName) {
    ctx().powerUserSettings.personas[avatar] = newName;
    if (avatar === (await currentAvatar())) {
      // 正在用的人设：和酒馆自己改名一样，顺便更新当前用户名
      const s = await stModule('script.js');
      if (s && typeof s.setUserName === 'function') await s.setUserName(newName);
    }
    await refreshStList(avatar);
  }
  async function setDescription(avatar, text) {
    const pu = ctx().powerUserSettings;
    if (avatar === (await currentAvatar())) {
      // 正在用的人设：填进酒馆自己的描述框，让酒馆按平时的流程保存（和手动在人设面板里改一样）
      const box = doc.getElementById('persona_description');
      if (box) {
        box.value = text;
        box.dispatchEvent(new P.Event('input', { bubbles: true }));
        if (pu.persona_description === text) return refreshStList(avatar);
      }
      pu.persona_description = text;
    }
    descriptor(avatar).description = text;
    await refreshStList(avatar);
  }
  async function setLorebook(avatar, book) {
    const pu = ctx().powerUserSettings;
    descriptor(avatar).lorebook = book;
    if (avatar === (await currentAvatar())) {
      pu.persona_description_lorebook = book; // 正在用的人设，酒馆读的是这一份
      doc.getElementById('persona_lore_button')?.classList.toggle('world_set', !!book);
    }
    await refreshStList(avatar);
  }
  async function worldNames() {
    try {
      if (hasTH('getWorldbookNames')) return (await TH.getWorldbookNames()) || [];
      if (hasTH('getLorebooks')) return (await TH.getLorebooks()) || [];
      const wi = await stModule('scripts/world-info.js');
      if (Array.isArray(wi?.world_names)) return [...wi.world_names];
    } catch (e) { /* 读不到就不显示 */ }
    return null;
  }

  // ---------- 复制一份 / 换头像 / 清理无效条目 / 人设生成器 ----------
  async function duplicatePersona(src) {
    const c = ctx();
    const pu = c.powerUserSettings;
    const name = String(pu.personas[src] ?? '');
    const imgRes = await P.fetch(stUrl('User Avatars/' + src), { cache: 'no-cache' });
    if (!imgRes.ok) throw new Error('读不到原来的头像');
    const blob = await imgRes.blob();
    const newId = `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '')}.png`;
    const form = new P.FormData();
    form.append('avatar', new P.File([blob], newId, { type: blob.type || 'image/png' }));
    form.append('overwrite_name', newId);
    const up = await P.fetch(stUrl('api/avatars/upload'), { method: 'POST', headers: reqHeaders({ omitContentType: true }), body: form });
    if (!up.ok) throw new Error('复制头像失败：' + up.status);
    const data = await up.json().catch(() => ({}));
    const id = data?.path || newId;
    const old = JSON.parse(JSON.stringify(pu.persona_descriptions?.[src] || { description: '' }));
    const base = old.title && old.title !== name ? old.title : '';
    pu.personas[id] = name;
    descriptor(id);
    pu.persona_descriptions[id] = { ...old, title: base ? `${base}·副本` : '副本', connections: [] }; // 不复制角色卡锁定
    if (avatarFiles) avatarFiles.add(id);
    const store = loadStore();
    if (store.personas[src]) store.personas[id] = JSON.parse(JSON.stringify(store.personas[src])); // 挂的卡也一起带上
    markSeen(store, id);
    saveStore(store);
    await refreshStList(id);
    return id;
  }
  // 换头像走酒馆自己的流程（同一个上传入口，有裁剪框），换完自动刷新
  async function changeAvatar(avatar, file, onDone) {
    const input = doc.getElementById('avatar_upload_file');
    const target = doc.getElementById('avatar_upload_overwrite');
    if (!input || !target) throw new Error('找不到酒馆的换头像入口');
    target.value = avatar;
    input.addEventListener('change', () => {
      const list = doc.getElementById('user_avatar_block');
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        obs && obs.disconnect();
        bust[avatar] = Date.now();
        onDone();
      };
      const obs = list ? new P.MutationObserver(() => setTimeout(finish, 300)) : null;
      if (obs) obs.observe(list, { childList: true, subtree: true });
      setTimeout(finish, 20000);
    }, { once: true });
    handFile(input, file);
  }
  async function cleanJunk(keys) {
    const pu = ctx().powerUserSettings;
    for (const k of keys) {
      delete pu.personas[k];
      if (pu.persona_descriptions) delete pu.persona_descriptions[k];
    }
    ctx().saveSettingsDebounced?.();
  }
  const weaverReady = () => typeof P.openPersonaWeaver === 'function';
  function openWeaver() {
    closePanel();
    try {
      P.openPersonaWeaver();
    } catch (e) {
      toast('error', '打不开人设生成器：' + errText(e));
    }
  }

  // ---------- 小工具 ----------
  function el(tag, props = {}, children = []) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'style') Object.assign(node.style, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  }
  function btn(text, onClick, extraStyle = {}) {
    return el('div', {
      className: 'menu_button', textContent: text, onclick: onClick,
      style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
    });
  }
  function chip(text, active, onClick, extra = {}) {
    return el('span', {
      textContent: text,
      onclick: (ev) => { ev.stopPropagation(); onClick && onClick(); },
      style: {
        fontSize: '0.8em', padding: '3px 9px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
        border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
        background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
        color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', opacity: active ? '1' : '0.8', ...extra,
      },
    });
  }
  const badge = (text) =>
    el('span', {
      textContent: text,
      style: { fontSize: '0.72em', padding: '1px 6px', borderRadius: '6px', flexShrink: '0', whiteSpace: 'nowrap',
        background: 'var(--SmartThemeQuoteColor, #c8885a)', color: 'var(--wbm-on-accent, #fff)' },
    });
  const muted = (text, extra = {}) => el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.6', ...extra } });
  const sectionTitle = (text) =>
    el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.7', padding: '10px 2px 4px', fontWeight: 'bold' } });
  function img(src, size) {
    return el('img', {
      src, loading: 'lazy', alt: '',
      style: { width: size, height: size, objectFit: 'cover', borderRadius: '8px', flexShrink: '0',
        border: '1px solid var(--SmartThemeBorderColor, #555)' },
    });
  }
  // 描述摘要：去掉开头千篇一律的「基本信息：姓名：xx」，把真正不一样的地方露出来
  function descSnippet(p, n = 60) {
    const esc = p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return p.desc
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^【?基本信息】?\s*[:：]?\s*/, '')
      .replace(new RegExp('^姓名\\s*[:：]\\s*' + esc + '\\s*[,，;；。]?\\s*'), '')
      .slice(0, n);
  }

  // 每页顶上一行用工作台共用的样式
  const header = (box, title, back, extra) => wbHeader(box, title, back, extra);
  const scrollBox = () =>
    el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column' } });
  const smallBtn = (text, onClick, extra = {}) =>
    btn(text, (ev) => { ev.stopPropagation(); onClick(); }, { padding: '3px 10px', fontSize: '0.85em', flexShrink: '0', ...extra });

  // ==========================================================
  //  首页：当前人设 / 本卡可用 / 新来的 / 名字 → 卡 → 人设
  // ==========================================================
  // names：选中的名字（可以多选，空 = 全部）；null = 还没定，打开时默认选当前人设的名字
  const ui = { names: null, panel: false, singles: false, query: '', scroll: 0 };

  async function mount(card) {
    card.innerHTML = '';
    if (!ctx().powerUserSettings) {
      header(card, '人设');
      card.append(muted('读不到酒馆的人设数据，请把酒馆更新到新版本再试'));
      return;
    }
    ui.query = '';
    ui.names = null;
    ui.panel = false;
    ui.scroll = 0;
    card.append(bunSay('小兔在找…', { opacity: '0.6' }));
    await refreshAvatarFiles();
    await showHome(card);
  }

  async function doSwitch(card, p, lock, then) {
    try {
      await switchTo(p.avatar, lock);
      toast('success', `${lock ? '锁好啦' : '换上啦'}：${p.name}${p.title ? ' · ' + p.title : ''}`);
    } catch (e) {
      toast('error', '换上失败：' + errText(e));
    }
    await then();
  }

  async function showHome(card) {
    card.innerHTML = '';
    header(card, '人设');
    const store = loadStore();
    resolveCards(store);
    const all = personaList();
    const byAvatar = new Map(all.map((p) => [p.avatar, p]));
    const cur = await currentAvatar();
    const lockAv = lockedAvatar();
    const curCard = currentCard();
    const curP = byAvatar.get(cur);
    if (!ui.names) ui.names = new Set(curP ? [curP.name] : []);
    const home = () => showHome(card);
    const cardsLabel = (p) => cardsOf(store, p.avatar).map(cardName).join('、');

    // 当前人设
    card.append(el('div', { className: 'xfw-cell xfw-using', onclick: () => curP && showDetail(card, curP.avatar), style: { display: 'flex', alignItems: 'center', gap: '12px', flexShrink: '0', padding: '10px 12px' } }, curP
      ? [
        pface(curP.avatar, '42px'),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { className: 'xfw-linev', textContent: curP.title ? `${curP.name} · ${curP.title}` : curP.name, style: { fontWeight: '600', fontSize: '1em' } }),
          el('div', { className: 'xfw-quiet', style: { marginTop: '3px' },
            textContent: lockAv === cur ? '正在用 · 已锁定在这个聊天' : lockAv ? '临时用着，这个聊天锁定的是另一个' : chatOpen() ? '正在用 · 没有锁定在这个聊天' : '正在用' }),
        ]),
        el('span', { className: 'xfw-liner', textContent: '›' }),
      ]
      : [bunSay('还没选人设呢', { opacity: '0.7' })]));

    const search = el('input', { className: 'text_pole', type: 'search', placeholder: '搜名字、备注、描述、卡名', value: ui.query });
    const barBox = el('div', { style: { flexShrink: '0' } });
    const paintBar = () => {
      for (const x of [...barBox.querySelectorAll('.xfw-icobtn')]) x.remove();
      const bar = barBox.firstElementChild;
      bar.append(icoBtn('filter', '按名字筛', () => { ui.panel = !ui.panel; render(); if (ui.panel) box.scrollTop = 0; }, { on: ui.panel, n: ui.names.size }));
      if (weaverReady()) bar.append(icoBtn('spark', '打开人设生成器', openWeaver));
    };
    barBox.append(toolBar(search, [el('span')]));
    barBox.querySelector('.xfw-bar > span:last-child').remove();
    card.append(barBox);
    const box = scrollBox();
    card.append(box);
    const row = (p, opts = {}) => personaRow(card, p, { cur, lockAv, store, home, ...opts });

    function render() {
      box.innerHTML = '';
      paintBar();
      const q = ui.query.trim().toLowerCase();
      if (q) {
        const hit = all.filter((p) => [p.name, p.rawTitle, p.desc, cardsLabel(p)].join('\n').toLowerCase().includes(q));
        box.append(secHead('搜到', hit.length));
        for (const p of hit) box.append(row(p, { showName: true, cards: cardsLabel(p) }));
        if (!hit.length) box.append(asEmpty(bunSay('小兔没找到…换个词试试？', { padding: '6px 2px', opacity: '0.7' })));
        return;
      }

      // 本卡可用
      if (curCard && !curCard.group) {
        const mine = all.filter((p) => cardsOf(store, p.avatar).some((r) => r.avatar === curCard.avatar));
        box.append(secHead(`这张卡能用的 · ${curCard.name}`, mine.length));
        for (const p of mine) box.append(row(p, { showName: true }));
        if (!mine.length) box.append(muted('这张卡还没挂人设：点开一个，选「挂到当前卡」就好', { padding: '2px 2px 6px' }));
      } else if (curCard && curCard.group) {
        box.append(muted('现在是群聊，没有「本卡可用」', { padding: '8px 2px' }));
      }

      // 新来的
      const fresh = all.filter((p) => isNew(store, p.avatar));
      if (fresh.length) {
        box.append(secHead('新来的，等你归类', fresh.length));
        for (const p of fresh) box.append(row(p, { showName: true, fresh: true }));
      }

      // 名字标签（最前面是「全部」）
      const byName = new Map();
      for (const p of all) {
        if (!byName.has(p.name)) byName.set(p.name, []);
        byName.get(p.name).push(p);
      }
      const names = [...byName.keys()].sort((a, b) => byName.get(b).length - byName.get(a).length || a.localeCompare(b, 'zh'));
      if (!names.length) {
        box.append(asEmpty(bunSay('这里还空空的，酒馆里还没有人设', { padding: '8px 2px', opacity: '0.7' })));
      } else {
        for (const n of [...ui.names]) if (!byName.has(n)) ui.names.delete(n);
        // 名字筛选：平时不占地方；选了名字排成一行，点漏斗图标铺出全部名字
        const sm = { fontSize: '0.85em', padding: '4px 11px' };
        const long = { maxWidth: '12em', overflow: 'hidden', textOverflow: 'ellipsis' };
        const toggle = (n) => {
          if (ui.names.has(n)) ui.names.delete(n);
          else ui.names.add(n);
          render();
        };
        const picked = [...ui.names];
        const multi = names.filter((n) => byName.get(n).length > 1);
        const singles = names.filter((n) => byName.get(n).length === 1);
        const filterRow = el('div', { className: 'pm-filter', style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', padding: '14px 0 2px' } }, [
          ...picked.map((n) => chip(`${n} ×`, true, () => toggle(n), { ...sm, padding: '4px 9px', ...long })),
          picked.length ? linkText('看全部', () => { ui.names.clear(); render(); }) : null,
        ].filter(Boolean));
        if (ui.panel) {
          const nameChip = (n) => chip(`${n} ${byName.get(n).length}`, ui.names.has(n), () => toggle(n), { ...sm, ...long });
          const kids = [el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, multi.map(nameChip))];
          if (singles.length) {
            kids.push(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8em', opacity: '0.75', marginTop: multi.length ? '4px' : '0' } }, [
              el('span', { textContent: `只有一个的（${singles.length}）` }),
              linkText(ui.singles ? '收起' : '展开', () => { ui.singles = !ui.singles; render(); }),
            ]));
            if (ui.singles) kids.push(el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, singles.map(nameChip)));
          }
          box.prepend(el('div', {
            className: 'pm-filterpanel',
            style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', marginTop: '2px', borderRadius: '12px', background: 'var(--xfw-soft, transparent)',
              border: '1px solid var(--SmartThemeBorderColor, #666)', maxHeight: '38vh', overflowY: 'auto', flexShrink: '0' },
          }, kids));
        }
        if (picked.length) box.append(filterRow);

        if (picked.length === 1) {
          // 只看一个名字：按卡分组，最后是没挂卡的
          const groups = new Map();
          const loose = [];
          for (const p of byName.get(picked[0])) {
            const refs = cardsOf(store, p.avatar);
            if (!refs.length) loose.push(p);
            for (const r of refs) {
              if (!groups.has(r.avatar)) groups.set(r.avatar, { ref: r, items: [] });
              groups.get(r.avatar).items.push(p);
            }
          }
          const ordered = [...groups.values()].sort((a, b) => {
            if (curCard && a.ref.avatar === curCard.avatar) return -1;
            if (curCard && b.ref.avatar === curCard.avatar) return 1;
            return cardName(a.ref).localeCompare(cardName(b.ref), 'zh');
          });
          for (const g of ordered) {
            if (curCard && !curCard.group && g.ref.avatar === curCard.avatar) continue; // 上面「这张卡能用的」已经列过了
            box.append(secHead(cardName(g.ref), g.items.length));
            for (const p of g.items) box.append(row(p, { indent: true }));
          }
          if (loose.length) {
            box.append(secHead('还没挂卡', loose.length));
            for (const p of loose) box.append(row(p, { indent: true }));
          }
        } else {
          // 全部 / 选了好几个名字：一个名字一组，每行写上挂在哪些卡；只有一个的名字合成一组
          const shown = picked.length ? names.filter((n) => ui.names.has(n)) : names;
          const solo = [];
          for (const n of shown) {
            if (byName.get(n).length === 1 && !picked.length) {
              solo.push(byName.get(n)[0]);
              continue;
            }
            box.append(secHead(n, byName.get(n).length));
            for (const p of byName.get(n)) box.append(row(p, { indent: true, cards: cardsLabel(p) }));
          }
          if (solo.length) {
            box.append(secHead('只有一个的名字', solo.length));
            for (const p of solo) box.append(row(p, { indent: true, showName: true, cards: cardsLabel(p) }));
          }
        }
      }

      // 无效条目（人设生成器留下的）
      const junk = junkList();
      if (junk.length) {
        box.append(secHead('无效条目', junk.length));
        box.append(muted('这几条记录没有头像文件，不是真的人设，多半是人设生成器顺手留下的。删掉不影响任何人设。', { padding: '0 2px 6px' }));
        box.append(
          el('div', { style: { display: 'flex', gap: '6px', paddingBottom: '10px' } }, [
            smallBtn('清理掉', async () => {
              if (!(await askConfirm(`删除这 ${junk.length} 条无效记录？`, ['真正的人设不受影响。']))) return;
              await cleanJunk(junk);
              toast('success', `清掉 ${junk.length} 条啦`);
              render();
            }),
          ]),
        );
      }
    }

    search.addEventListener('input', () => {
      ui.query = search.value;
      render();
    });
    box.addEventListener('scroll', () => { ui.scroll = box.scrollTop; });
    render();
    box.scrollTop = ui.scroll;
  }

  function personaRow(card, p, o) {
    const isCur = p.avatar === o.cur;
    // 名字组里同名的一排，主标题用备注更好认；其他地方显示「名字 + 备注」
    const main = !o.showName && p.title ? p.title : p.name;
    const extra = o.showName && p.title ? p.title : '';
    const sub = [o.cards || '', descSnippet(p)].filter(Boolean).join(' · ') || '（没有描述）';
    return el('div', { className: 'pm-row xfw-line', onclick: () => showDetail(card, p.avatar), style: { padding: '9px 0' } }, [
      pface(p.avatar, '40px'),
      el('div', { style: { flex: '1', minWidth: '0' } }, [
        el('div', { className: 'xfw-linev', textContent: extra ? `${main} · ${extra}` : main, style: { fontWeight: '600' } }),
        el('div', { className: 'xfw-quiet', textContent: sub, style: { marginTop: '4px' } }),
      ]),
      isCur ? el('span', { className: 'xfw-state', textContent: o.lockAv === p.avatar ? '用着 · 已锁' : '用着' })
        : el('span', { className: 'xfw-linego', textContent: '换上', onclick: (ev) => { ev.stopPropagation(); doSwitch(card, p, false, o.home); } }),
      o.fresh
        ? el('span', { className: 'xfw-linego', textContent: '放着', style: { opacity: '0.6' }, onclick: async (ev) => {
          ev.stopPropagation();
          markSeen(o.store, p.avatar);
          saveStore(o.store);
          await o.home();
        } })
        : null,
    ]);
  }
  // 人设头像：3:4 的小图
  const pface = (av, w) => el('div', { className: 'xfw-cov', style: { width: w, borderRadius: '7px' } }, [el('img', { alt: '', src: thumbUrl('persona', av), loading: 'lazy' })]);

  // ==========================================================
  //  人设详情：换上 / 锁定 / 改名 / 备注 / 头像 / 复制 / 挂卡 / 世界书 / 描述
  // ==========================================================
  async function showDetail(card, avatar, backTo) {
    card.innerHTML = '';
    let descDirty = false;
    const back = async () => {
      if (descDirty && !(await askConfirm('描述改了还没保存', ['直接返回的话，改的描述就不要了。']))) return;
      if (backTo) backTo();
      else showHome(card);
    };
    header(card, '人设详情', back);
    const store = loadStore();
    const p = personaList().find((x) => x.avatar === avatar);
    if (!p) {
      card.append(muted('找不到这个人设，可能已经被删掉了'));
      return;
    }
    const cur = await currentAvatar();
    const lockAv = lockedAvatar();
    const curCard = currentCard();
    const isCur = cur === avatar;
    const reload = () => showDetail(card, avatar, backTo);
    // 从这页跳去别的页签后，「返回」回到这个人设的详情
    const comeBack = () => { selectTab('personas'); Hub.mounted.personas = true; return reload(); };
    const box = scrollBox();
    box.style.gap = '14px';
    card.append(box);
    const fieldBox = (label, ...children) => el('div', { className: 'xfw-field' }, [el('span', { textContent: label }), ...children]);
    const input = (value, placeholder) =>
      el('input', { className: 'text_pole', value, placeholder, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
    const act = async (fn, okMsg) => {
      try {
        await fn();
        if (okMsg) toast('success', okMsg);
      } catch (e) {
        toast('error', '操作失败：' + errText(e));
      }
      await reload();
    };

    // 头像（点一下换头像）+ 名字
    const doChangeAvatar = (file) => {
      changeAvatar(avatar, file, () => {
        toast('success', '头像换好啦');
        reload();
      }).catch((e) => toast('error', errText(e)));
    };
    const avatarPick = { accept: 'image/*', label: '换头像', onFiles: doChangeAvatar };
    const face = coverFile(pface(avatar, '96px'), avatarPick);
    const lockedHere = isCur && lockAv === avatar;
    box.append(el('div', { className: 'xfw-hero' }, [
      face,
      el('div', { className: 'xfw-herotext', style: { justifyContent: 'center' } }, [
        el('div', { className: 'xfw-heroname', textContent: p.name }),
        p.title ? el('div', { textContent: p.title, style: { fontSize: '0.95em', opacity: '0.85' } }) : null,
        el('div', { className: 'xfw-quiet', textContent: lockedHere ? '正在用 · 已锁定在这个聊天' : isCur ? '正在用' : '没在用' }),
      ]),
    ]));

    // 换上 / 锁定
    const mainBtn = (t, fn) => el('div', { className: 'xfw-main', textContent: t, onclick: fn });
    const sideBtn = (t, fn) => el('div', { className: 'xfw-side', textContent: t, style: { padding: '0 20px' }, onclick: fn });
    const actions = [];
    if (!chatOpen()) {
      if (!isCur) actions.push(mainBtn('换上', () => doSwitch(card, p, false, reload)));
    } else if (lockedHere) actions.push(sideBtn('解除锁定', () => act(() => lockHere(false), '解锁啦')));
    else {
      actions.push(mainBtn(isCur ? '锁定到这个聊天' : '换上并锁定', () => doSwitch(card, p, true, reload)));
      if (!isCur) actions.push(sideBtn('只换上', () => doSwitch(card, p, false, reload)));
    }
    if (actions.length) box.append(el('div', { className: 'xfw-contbtns' }, actions));
    if (chatOpen() && !lockedHere) box.append(muted('锁定后，打开这个聊天会自动换回这个人设。', { marginTop: '-6px', textAlign: 'center' }));

    // 换头像 / 复制 / 生成器
    const iconAct = (icon, label, fn) => {
      const a = el('div', { className: 'xfw-act', onclick: fn }, [ico(icon), el('span', { textContent: label })]);
      a.setAttribute('role', 'button');
      return a;
    };
    const acts = [
      coverFile(iconAct('photo', '换头像', null), avatarPick),
      iconAct('box', '复制一份', async () => {
        try {
          const id = await duplicatePersona(avatar);
          toast('success', '已复制一份，改改备注和描述就是新人设啦');
          await showDetail(card, id);
        } catch (e) {
          toast('error', '复制失败：' + errText(e));
        }
      }),
      weaverReady()
        ? iconAct('spark', '用生成器改', async () => {
          if (!isCur) {
            try {
              await switchTo(avatar, false); // 人设生成器改的是正在用的人设，所以先换上它
            } catch (e) {
              return toast('error', '换上失败：' + errText(e));
            }
          }
          openWeaver();
        })
        : null,
    ].filter(Boolean);
    box.append(el('div', { className: 'xfw-acts', style: { gridTemplateColumns: `repeat(${acts.length}, minmax(0, 1fr))` } }, acts));

    // 两格：挂在哪些卡 / 人设世界书。点一格，下面展开来改
    let refs = cardsOf(store, avatar);
    const setRefs = (list) => {
      refs = list;
      store.personas[avatar] = { ...(store.personas[avatar] || {}), cards: list };
      if (!list.length) delete store.personas[avatar];
      markSeen(store, avatar);
      saveStore(store);
      paintQuad();
    };
    const quad = el('div', { className: 'xfw-quad' });
    const panel = el('div', { className: 'xfw-quadpanel', style: { display: 'none' } });
    let books = null;
    if (openCell.av !== avatar) openCell = { av: avatar, k: isNew(store, avatar) ? 'cards' : '' };
    const paintQuad = () => {
      const pick = (k) => () => { openCell.k = openCell.k === k ? '' : k; openCell.swap = false; paintQuad(); };
      const a = quadCell('card', '挂在哪些卡', refs.length > 1 ? `${cardName(refs[0])} 等 ${refs.length} 张` : refs[0] ? cardName(refs[0]) : '', '还没挂', pick('cards'));
      const b = quadCell('book', '人设世界书', p.lorebook, '没有', pick('book'));
      a.classList.toggle('on', openCell.k === 'cards');
      b.classList.toggle('on', openCell.k === 'book');
      quad.replaceChildren(a, b);
      panel.style.display = openCell.k ? '' : 'none';
      panel.innerHTML = '';
      const addLine = (t, fn) => el('div', { className: 'xfw-line', onclick: fn }, [el('span', { className: 'xfw-linev', textContent: t }), el('span', { className: 'xfw-liner', textContent: '＋' })]);
      if (openCell.k === 'cards') {
        for (const r2 of refs) panel.append(boundRow(cardName(r2), () => jumpCard(r2.avatar, comeBack), () => { setRefs(refs.filter((x) => x.avatar !== r2.avatar)); toast('info', `已从「${r2.name}」拿下来`); }, '档案 ›'));
        if (curCard && !curCard.group && !refs.some((r2) => r2.avatar === curCard.avatar)) {
          panel.append(addLine(`挂到当前卡：${curCard.name}`, () => { setRefs([...refs, { avatar: curCard.avatar, name: curCard.name }]); toast('success', `已挂到「${curCard.name}」`); }));
        }
        panel.append(addLine('挂到别的卡…', () => showCardPicker(card, avatar)));
        if (isNew(store, avatar)) panel.append(el('div', { className: 'xfw-line', onclick: () => {
          markSeen(store, avatar);
          saveStore(store);
          toast('info', '已放进「还没挂卡」');
          openCell.k = '';
          paintQuad();
        } }, [el('span', { className: 'xfw-linev', textContent: '先放着，不挂卡', style: { opacity: '0.6' } })]));
      } else if (openCell.k === 'book') {
        const bindBook = async (n) => {
          try {
            await setLorebook(avatar, n);
            p.lorebook = n;
            openCell.swap = false;
            toast('success', n ? `绑好啦：${n}` : '已解除人设世界书');
          } catch (e) {
            toast('error', '保存失败：' + errText(e));
          }
          paintQuad();
        };
        const others = (hint) => (books ? bookPickList(books, [p.lorebook], bindBook, hint) : []);
        if (p.lorebook) {
          panel.append(...Books.bookPeek(p.lorebook, {
            swapping: !!openCell.swap, onSwap: (on) => { openCell.swap = on; paintQuad(); }, back: comeBack,
            off: () => bindBook(''), picker: () => others('换成别的…'),
          }));
        } else panel.append(muted('用这个人设时，绑上的世界书也会一起生效。', { padding: '9px 0 0' }), ...others('找一本绑上…'));
      }
    };
    box.append(el('div', {}, [quad, panel]));
    paintQuad();
    Promise.resolve(worldNames()).then((l) => {
      books = [...(l || [])].sort((a, b) => a.localeCompare(b, 'zh'));
      if (quad.isConnected && openCell.k === 'book') paintQuad();
    }, () => {});

    // 名字
    const nameInput = input(p.name, '名字');
    nameInput.addEventListener('change', async () => {
      const v = nameInput.value.trim();
      if (!v) {
        nameInput.value = p.name;
        return toast('warning', '名字不能为空');
      }
      if (v === p.name) return;
      try {
        await renamePersona(avatar, v);
        toast('success', `已改名：${v}`);
      } catch (e) {
        toast('error', '改名失败：' + errText(e));
      }
      reload();
    });
    nameInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') nameInput.blur(); });
    box.append(fieldBox('名字', nameInput, isCur ? muted('已经发出去的消息上，显示的还是旧名字') : null));

    // 备注（酒馆自带的人设标题）
    const titleInput = input(p.rawTitle, '比如：现在线、未来线、十八岁·上学');
    titleInput.addEventListener('change', async () => {
      const v = titleInput.value.trim();
      if (v === p.rawTitle) return;
      try {
        await setTitle(avatar, v);
        p.rawTitle = v;
        toast('success', v ? `备注记下啦：${v}` : '已清空备注');
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    });
    titleInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') titleInput.blur(); });
    box.append(fieldBox('备注', titleInput,
      muted(p.rawTitle && p.rawTitle === p.name ? '现在备注和名字一样，改成「现在线」「未来线」这种更好认' : '酒馆自己的人设列表里也能看到')));

    // 描述（可以改）
    const area = el('textarea', {
      className: 'text_pole', rows: 12,
      style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.55', fontFamily: 'inherit' },
    });
    area.value = p.desc;
    const count = el('span', { style: { fontSize: '0.75em', opacity: '0.55' } });
    const saveDesc = btn('保存描述', async () => {
      if (!descDirty) return toast('info', '描述没有改动');
      try {
        await setDescription(avatar, area.value);
        p.desc = area.value;
        descDirty = false;
        refresh();
        toast('success', '描述存好啦');
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }, { fontWeight: 'bold' });
    const refresh = () => {
      descDirty = area.value !== p.desc;
      count.textContent = `${area.value.length} 字`;
      saveDesc.textContent = descDirty ? '保存描述 •' : '保存描述';
    };
    area.addEventListener('input', refresh);
    refresh();
    box.append(
      fieldBox('描述', area,
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
          count,
          el('span', { style: { flex: '1' } }),
          btn('还原', () => { area.value = p.desc; refresh(); }),
          saveDesc,
        ])),
    );

    box.append(el('div', { className: 'xfw-dangerline', textContent: '删除这个人设', onclick: async () => {
      try {
        if (!(await deletePersona(avatar))) return;
        toast('success', `已删除人设：${p.name}${p.title ? ' · ' + p.title : ''}`);
        descDirty = false;
        if (backTo) backTo();
        else showHome(card);
      } catch (e) {
        toast('error', '删除失败：' + errText(e));
      }
    } }));
  }
  let openCell = { av: '', k: '' }; // 人设详情里展开着的那一格

  // 删人设：和酒馆人设面板里的删除做的事一样
  async function deletePersona(avatar) {
    const c = ctx();
    const pu = c.powerUserSettings;
    const name = String(pu.personas?.[avatar] ?? '');
    const title = String(pu.persona_descriptions?.[avatar]?.title ?? '');
    const ok = await askConfirm(`删除人设：${name}${title && title !== name ? ' · ' + title : ''}`, [
      '头像、名字、描述、绑定的世界书和锁定关系都会删掉。', '<b>删了就找不回来了。</b>',
    ]);
    if (!ok) return false;
    const wasCurrent = (await currentAvatar()) === avatar;
    const res = await P.fetch(stUrl('api/avatars/delete'), { method: 'POST', headers: reqHeaders(), body: JSON.stringify({ avatar }) });
    if (!res.ok) throw new Error('酒馆返回 ' + res.status);
    delete pu.personas[avatar];
    if (pu.persona_descriptions) delete pu.persona_descriptions[avatar];
    if (pu.default_persona === avatar) pu.default_persona = null;
    if (c.chatMetadata?.persona === avatar) {
      delete c.chatMetadata.persona;
      await c.saveMetadata?.();
    }
    const store = loadStore();
    delete store.personas[avatar];
    store.seen = store.seen.filter((a) => a !== avatar);
    saveStore(store);
    if (avatarFiles) avatarFiles.delete(avatar);
    c.saveSettingsDebounced?.();
    try {
      await c.eventSource?.emit?.(c.eventTypes?.PERSONA_DELETED || 'personaDeleted', { avatarId: avatar, name });
    } catch (e) { /* 别的扩展的事 */ }
    // 删的是正在用的：换到默认人设，没有就换到第一个
    if (wasCurrent) {
      const next = (pu.default_persona && pu.personas[pu.default_persona]) ? pu.default_persona : personaList()[0]?.avatar;
      if (next) {
        try {
          await switchTo(next, false);
        } catch (e) { /* 换不过去就算了 */ }
      }
    }
    await refreshStList(null);
    return true;
  }

  // ---------- 选卡 ----------
  function showCardPicker(card, avatar) {
    card.innerHTML = '';
    header(card, '挂到哪张卡', () => showDetail(card, avatar));
    const store = loadStore();
    const refs = cardsOf(store, avatar);
    const search = el('input', {
      className: 'text_pole', type: 'search', placeholder: '搜索角色卡…',
      style: { width: '100%', margin: '0', boxSizing: 'border-box', flexShrink: '0' },
    });
    card.append(search);
    const box = scrollBox();
    card.append(box);
    const chars = [...(ctx().characters || [])].filter((c) => c && c.avatar).sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh'));
    const render = () => {
      box.innerHTML = '';
      const q = search.value.trim().toLowerCase();
      const list = chars.filter((c) => !q || String(c.name).toLowerCase().includes(q));
      for (const c of list) {
        const on = refs.some((r) => r.avatar === c.avatar);
        box.append(
          el('div', {
            className: 'pm-row',
            onclick: () => {
              if (on) return toast('info', '已经挂在这张卡下了');
              store.personas[avatar] = { ...(store.personas[avatar] || {}), cards: [...refs, { avatar: c.avatar, name: c.name }] };
              markSeen(store, avatar);
              saveStore(store);
              toast('success', `已挂到「${c.name}」`);
              showDetail(card, avatar);
            },
            style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 2px', cursor: 'pointer',
              borderBottom: '1px solid var(--SmartThemeBorderColor, #444)', opacity: on ? '0.5' : '1' },
          }, [
            img(thumbUrl('avatar', c.avatar), '36px'),
            el('span', { textContent: c.name, style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
            on ? el('span', { textContent: '已挂', style: { fontSize: '0.8em', opacity: '0.7' } }) : null,
          ]),
        );
      }
      if (!list.length) box.append(asEmpty(bunSay('小兔没找到这张卡…', { padding: '6px 2px', opacity: '0.7' })));
    };
    search.addEventListener('input', render);
    render();
  }

  // 给卡片档案用：把人设挂到一张卡上 / 拿下来
  function linkCard(avatar, ref, on) {
    const store = loadStore();
    const rest = cardsOf(store, avatar).filter((r) => r.avatar !== ref.avatar);
    const list = on ? [...rest, { avatar: ref.avatar, name: ref.name }] : rest;
    store.personas[avatar] = { ...(store.personas[avatar] || {}), cards: list };
    if (!list.length) delete store.personas[avatar];
    markSeen(store, avatar);
    saveStore(store);
  }
  return { mount, detail: (card, avatar, back) => showDetail(card, avatar, back), linkCard, personaList, currentAvatar, lockedAvatar, chatOpen, thumbUrl, switchTo, setDescription };
});

// ==========================================================
//  页签：世界书（原「世界书管家」）
// ==========================================================
const Books = safeModule('世界书', () => {
  const DEFAULT_MARK = '↓↓↓'; // 默认的分隔标记
  const STORE_KEY = 'wb_category_toggle_v2'; // 设置和方案存在浏览器本地（沿用 v2 的存档）
  // ---------- 兼容酒馆助手新旧两套接口 ----------
  function getApi() {
    if (hasTH('getWorldbook') && hasTH('updateWorldbookWith')) {
      // 新版：getWorldbook / updateWorldbookWith，条目标题字段叫 name
      return {
        names: async () => (hasTH('getWorldbookNames') ? await TH.getWorldbookNames() : []),
        read: async (book) =>
          (await TH.getWorldbook(book)).map((e, i) => ({
            uid: e.uid, title: String(e.name ?? ''), enabled: !!e.enabled,
            constant: e.strategy?.type === 'constant', order: i, // 新版已按世界书里的顺序排好
            text: String(e.content ?? ''), keys: (e.strategy?.keys || []).map(String),
          })),
        setEnabled: async (book, uidMap) => {
          await TH.updateWorldbookWith(book, (list) =>
            list.map((e) => (uidMap.has(e.uid) ? { ...e, enabled: uidMap.get(e.uid) } : e)),
          );
        },
        getGlobal: hasTH('getGlobalWorldbookNames') ? async () => await TH.getGlobalWorldbookNames() : null,
        setGlobal: hasTH('rebindGlobalWorldbooks') ? async (names) => await TH.rebindGlobalWorldbooks(names) : null,
        getChar: hasTH('getCharWorldbookNames') ? async () => await TH.getCharWorldbookNames('current') : null,
        setChar: hasTH('rebindCharWorldbooks') ? async (cw) => await TH.rebindCharWorldbooks('current', cw) : null,
        detail: async (book, uid) => {
          const e = (await TH.getWorldbook(book)).find((x) => x.uid === uid);
          return e ? detailFromNew(e) : null;
        },
        saveDetail: async (book, uid, patch) => {
          await TH.updateWorldbookWith(book, (list) => list.map((e) => (e.uid === uid ? patchNew(e, patch) : e)));
        },
      };
    }
    if (hasTH('getLorebookEntries') && hasTH('setLorebookEntries')) {
      // 旧版：getLorebookEntries / setLorebookEntries，条目标题字段叫 comment
      return {
        names: async () => (hasTH('getLorebooks') ? await TH.getLorebooks() : []),
        read: async (book) =>
          (await TH.getLorebookEntries(book)).map((e) => ({
            uid: e.uid, title: String(e.comment ?? ''), enabled: !!e.enabled,
            constant: e.type === 'constant', order: e.display_index ?? e.uid,
            text: String(e.content ?? ''), keys: (e.keys || []).map(String),
          })),
        setEnabled: async (book, uidMap) => {
          await TH.setLorebookEntries(book, [...uidMap].map(([uid, enabled]) => ({ uid, enabled })));
        },
        getGlobal: hasTH('getLorebookSettings')
          ? async () => (await TH.getLorebookSettings()).selected_global_lorebooks || []
          : null,
        setGlobal: hasTH('setLorebookSettings')
          ? async (names) => await TH.setLorebookSettings({ selected_global_lorebooks: names })
          : null,
        getChar: hasTH('getCharLorebooks') ? async () => await TH.getCharLorebooks({ type: 'all' }) : null,
        setChar: hasTH('setCurrentCharLorebooks') ? async (cw) => await TH.setCurrentCharLorebooks(cw) : null,
        detail: async (book, uid) => {
          const e = (await TH.getLorebookEntries(book)).find((x) => x.uid === uid);
          return e ? detailFromOld(e) : null;
        },
        saveDetail: async (book, uid, patch) => {
          await TH.setLorebookEntries(book, [{ uid, ...patchOld(patch) }]);
        },
      };
    }
    return null;
  }

  // ---------- 条目详情：新旧接口统一成同一种格式 ----------
  // posv 是插入位置；按深度插入时带上身份，比如 at_depth:system
  function detailFromNew(e) {
    const st = e.strategy || {}, k2 = st.keys_secondary || {}, po = e.position || {};
    const rc = e.recursion || {}, ef = e.effect || {};
    return {
      uid: e.uid, title: String(e.name ?? ''), enabled: !!e.enabled, type: st.type || 'selective',
      keys: (st.keys || []).map(String), keys2: (k2.keys || []).map(String), logic: k2.logic || 'and_any',
      posv: po.type === 'at_depth' ? 'at_depth:' + (po.role || 'system') : po.type || 'after_character_definition',
      depth: po.depth ?? 4, order: po.order ?? 100, prob: e.probability ?? 100, content: String(e.content ?? ''),
      sticky: ef.sticky ?? null, cooldown: ef.cooldown ?? null, delay: ef.delay ?? null,
      noIn: !!rc.prevent_incoming, noOut: !!rc.prevent_outgoing,
    };
  }
  // 新版接口读出来的正则关键词是 RegExp，写回去也用 RegExp，和它自己的格式保持一致
  function asRegExp(k) {
    const m = /^\/(.+)\/([a-z]*)$/.exec(k);
    if (!m) return k;
    try {
      return new RegExp(m[1], m[2]);
    } catch (e) {
      return k; // 写错的正则原样存成文字，酒馆里也能看到
    }
  }
  function patchNew(e, p) {
    const n = { ...e };
    const st = (n.strategy = { ...e.strategy, keys_secondary: { ...(e.strategy?.keys_secondary || {}) } });
    const po = (n.position = { ...e.position });
    n.recursion = { ...e.recursion };
    n.effect = { ...e.effect };
    if ('title' in p) n.name = p.title;
    if ('enabled' in p) n.enabled = p.enabled;
    if ('content' in p) n.content = p.content;
    if ('prob' in p) n.probability = p.prob;
    if ('type' in p) st.type = p.type;
    if ('keys' in p) st.keys = p.keys.map(asRegExp);
    if ('keys2' in p) st.keys_secondary.keys = p.keys2.map(asRegExp);
    if ('logic' in p) st.keys_secondary.logic = p.logic;
    if ('posv' in p) {
      const [type, role] = p.posv.split(':');
      po.type = type;
      if (role) po.role = role;
    }
    if ('depth' in p) po.depth = p.depth;
    if ('order' in p) po.order = p.order;
    for (const k of ['sticky', 'cooldown', 'delay']) if (k in p) n.effect[k] = p[k];
    if ('noIn' in p) n.recursion.prevent_incoming = p.noIn;
    if ('noOut' in p) n.recursion.prevent_outgoing = p.noOut;
    return n;
  }
  function detailFromOld(e) {
    const m = /^at_depth_as_(\w+)$/.exec(e.position || '');
    return {
      uid: e.uid, title: String(e.comment ?? ''), enabled: !!e.enabled, type: e.type || 'selective',
      keys: (e.keys || []).map(String), keys2: (e.filters || []).map(String), logic: e.logic || 'and_any',
      posv: m ? 'at_depth:' + m[1] : e.position || 'after_character_definition',
      depth: e.depth ?? 4, order: e.order ?? 100, prob: e.probability ?? 100, content: String(e.content ?? ''),
      sticky: e.sticky ?? null, cooldown: e.cooldown ?? null, delay: e.delay ?? null,
      noIn: !!e.exclude_recursion, noOut: !!e.prevent_recursion,
    };
  }
  function patchOld(p) {
    const map = {
      title: 'comment', enabled: 'enabled', type: 'type', keys: 'keys', keys2: 'filters', logic: 'logic',
      depth: 'depth', order: 'order', prob: 'probability', content: 'content', sticky: 'sticky',
      cooldown: 'cooldown', delay: 'delay', noIn: 'exclude_recursion', noOut: 'prevent_recursion',
    };
    const o = {};
    for (const [k, v] of Object.entries(p)) if (map[k]) o[map[k]] = v;
    if ('posv' in p) {
      const [type, role] = p.posv.split(':');
      o.position = type === 'at_depth' ? 'at_depth_as_' + (role || 'system') : type;
    }
    return o;
  }
  // 关键词：按英文逗号拆开（中文逗号、换行也当分隔）；/…/ 正则里面就算有逗号也不会被拆开
  // 存进世界书的是拆好的一个个关键词，不是带逗号的一整串字
  function parseKeys(text) {
    const out = [];
    const reKey = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[\n])+\/[a-z]*(?=\s*(?:[,，\n]|$))/y;
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /[\s,，]/.test(text[i])) i++;
      if (i >= text.length) break;
      reKey.lastIndex = i;
      const m = text[i] === '/' ? reKey.exec(text) : null;
      if (m) {
        out.push(m[0]);
        i = reKey.lastIndex;
        continue;
      }
      let j = i;
      while (j < text.length && !/[,，\n]/.test(text[j])) j++;
      const t = text.slice(i, j).trim();
      if (t) out.push(t);
      i = j;
    }
    return out;
  }

  function currentCharName() {
    try {
      const ctx = (P.SillyTavern && P.SillyTavern.getContext && P.SillyTavern.getContext()) || null;
      if (ctx && ctx.characterId !== undefined && ctx.characters && ctx.characters[ctx.characterId])
        return ctx.characters[ctx.characterId].name;
      return ctx && ctx.name2 ? ctx.name2 : '';
    } catch (e) {
      return '';
    }
  }

  // ---------- 分组：有标记按标记分，没有就整本平铺 ----------
  function groupEntries(entries, mark) {
    const sorted = [...entries].sort((a, b) => a.order - b.order);
    const hasMark = !!mark && sorted.some((e) => e.title.includes(mark));
    if (!hasMark) return { flat: true, groups: [{ name: '全部条目', items: sorted }] };
    const groups = [];
    let cur = null;
    for (const e of sorted) {
      if (e.title.includes(mark)) {
        cur = { name: e.title.split(mark).join('').trim() || '（无名分类）', items: [] };
        groups.push(cur);
        continue; // 分隔条目本身不参与开关
      }
      if (!cur) {
        cur = { name: '（未分类）', items: [] };
        groups.push(cur);
      }
      cur.items.push(e);
    }
    return { flat: false, groups: groups.filter((g) => g.items.length > 0) };
  }

  // ---------- 本地存储 ----------
  function loadStore() {
    try {
      return JSON.parse(P.localStorage.getItem(STORE_KEY)) || {};
    } catch (e) {
      return {};
    }
  }
  function saveStore(store) {
    try {
      P.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) {
      toast('error', '保存失败：' + errText(e));
    }
  }

  // ---------- 小工具：在酒馆页面上建元素 ----------
  function el(tag, props = {}, children = []) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'style') Object.assign(node.style, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  }
  function btn(text, onClick, extraStyle = {}) {
    return el('div', {
      className: 'menu_button', textContent: text, onclick: onClick,
      style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
    });
  }
  function checkbox(state) {
    const box = el('input', { type: 'checkbox', style: { width: '18px', height: '18px', margin: '0', flexShrink: '0' } });
    box.checked = state === true;
    box.indeterminate = state === 'mixed';
    return box;
  }
  // 绑定用的小标签：亮着 = 已绑定
  function chip(text, active, onClick, title) {
    return el('span', {
      textContent: text, title,
      onclick: (ev) => { ev.stopPropagation(); onClick(); },
      style: {
        fontSize: '0.78em', padding: '2px 7px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
        border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
        background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
        color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', opacity: active ? '1' : '0.65',
      },
    });
  }
  const sectionTitle = (text) =>
    el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.65', padding: '10px 2px 4px', fontWeight: 'bold' } });

  // 每页顶上一行用工作台共用的样式
  const header = (box, title, back, extra) => wbHeader(box, title, back, extra);

  // 一条条目（世界书页和卡片档案共用）：前面的勾是开关，点标题原地展开内容，最右边的小图标进去改设置
  function entryRow(i, { on, indent = false, changed = false, seen, onSwitch, onDetail }) {
    const box = checkbox(on);
    box.classList.add('xfw-switch');
    box.disabled = !!i.locked;
    box.addEventListener('change', () => { Feel.tick(); onSwitch(box.checked, box); });
    const wrap = el('div', { className: 'xfw-entry' + (i.locked ? ' locked' : '') });
    const paint = () => {
      const open = seen.has(i.uid);
      wrap.classList.toggle('on', open);
      wrap.querySelector('.xfw-entrytext')?.remove();
      if (!open) return;
      const text = i.text.trim();
      const keys = i.constant ? [] : i.keys;
      wrap.append(el('div', { className: 'xfw-entrytext' + (indent ? ' in' : '') }, [
        keys.length ? el('small', { textContent: '提到这些词才生效：' + keys.join('、') }) : null,
        el('p', { textContent: text || i.empty || '这条里面没有写内容。', style: text ? {} : { opacity: '0.55' } }),
        text.length > 300 ? el('div', { className: 'xfw-entryend', textContent: '收起', onclick: () => { flip(); wrap.scrollIntoView({ block: 'nearest' }); } }) : null,
      ].filter(Boolean)));
    };
    const flip = () => {
      if (seen.has(i.uid)) seen.delete(i.uid);
      else seen.add(i.uid);
      Feel.grow(wrap, paint);
    };
    const name = el('div', { className: 'xfw-entryname', onclick: flip }, [
      el('span', { textContent: i.title || `（无标题 #${i.uid}）` }),
      i.constant || i.tag ? el('small', { textContent: i.tag || '常驻' }) : null,
      changed ? el('b', { textContent: '•', title: '有未应用的改动' }) : null,
    ].filter(Boolean));
    name.setAttribute('role', 'button');
    const set = el('div', { className: 'xfw-entryset', title: '改这条的设置', onclick: onDetail }, [ico('slide')]);
    set.setAttribute('role', 'button');
    set.setAttribute('aria-label', `改「${i.title || '这条'}」的设置`);
    wrap.append(el('div', { className: 'xfw-entryrow' + (indent ? ' in' : '') }, [
      el('label', { className: 'xfw-entrytick' }, [box]), name, set,
    ]));
    paint();
    return wrap;
  }

  // 卡片档案、人设详情里点开世界书那一格：直接看这本书的条目，开关当场生效
  let peekAt = { book: '', seen: new Set(), folds: new Set(), q: '', y: 0 }; // 看到哪儿了（进去改设置再回来还在原处）
  function entryPeek(book, back, go = null) {
    if (peekAt.book !== book) peekAt = { book, seen: new Set(), folds: new Set(), q: '', y: 0 };
    const at = peekAt;
    const info = el('div', { className: 'xfw-peekinfo' });
    const list = el('div', { className: 'xfw-peeklist' }, [bunSay('小兔在翻…', { opacity: '0.6', padding: '8px 0' })]);
    list.addEventListener('scroll', () => { if (list.dataset.ok) at.y = list.scrollTop; }, { passive: true });
    const wrap = el('div', {}, [info, list]);
    const api = getApi();
    let writing = Promise.resolve();
    (async () => {
      let entries;
      try {
        if (!api) throw new Error('没找到酒馆助手的世界书接口');
        entries = await api.read(book);
      } catch (e) {
        list.replaceChildren(muted('这本书读不出来：' + errText(e), { padding: '8px 0' }));
        return;
      }
      const marks = loadStore().marks || {};
      const grouped = groupEntries(entries, book in marks ? marks[book] : DEFAULT_MARK);
      const all = grouped.groups.flatMap((g) => g.items);
      const count = el('span');
      const paintCount = () => { count.textContent = all.length ? `开着 ${all.filter((i) => i.enabled).length} / ${all.length} 条` : ''; };
      const turn = (i, v, box) => {
        i.enabled = v;
        paintCount();
        writing = writing.then(() => api.setEnabled(book, new Map([[i.uid, v]]))).catch((e) => {
          i.enabled = !v;
          box.checked = !v;
          paintCount();
          toast('error', '没改成：' + errText(e));
        });
      };
      const line = (i) => entryRow(i, {
        on: i.enabled, seen: at.seen, indent: !grouped.flat, onSwitch: (v, box) => turn(i, v, box),
        onDetail: async () => {
          await writing;
          if (go) go.entry(i.uid);
          else jumpTo('books', (pane, b) => openEntry(pane, book, i.uid, b), back);
        },
      });
      const paint = () => {
        const w = at.q.trim().toLowerCase();
        const rows = [];
        for (const g of grouped.groups) {
          const items = g.items.filter((i) => !w || i.title.toLowerCase().includes(w));
          if (w && !items.length) continue;
          const open = grouped.flat || w || at.folds.has(g.name);
          if (!grouped.flat) {
            rows.push(el('div', { className: 'xfw-peekgroup' + (open ? ' on' : ''), onclick: () => { if (at.folds.has(g.name)) at.folds.delete(g.name); else at.folds.add(g.name); paint(); } },
              [el('span', { textContent: g.name }), el('small', { textContent: `${g.items.filter((i) => i.enabled).length}/${g.items.length}` }), ico('down')]));
          }
          if (open) rows.push(...items.map(line));
        }
        Feel.grow(list, () => list.replaceChildren(...(rows.length ? rows : [muted(w ? '没有这一条' : '这本书里还没有条目', { padding: '8px 0' })])));
      };
      paintCount();
      const whole = el('u', { textContent: '整本 ›', onclick: () => (go ? go.whole() : jumpBook(book, back)) });
      whole.setAttribute('role', 'button');
      info.append(count, whole);
      if (all.length > 12) {
        const q = el('input', { className: 'text_pole', type: 'search', placeholder: '找一条', value: at.q });
        q.addEventListener('input', () => { at.q = q.value; paint(); });
        info.after(q);
      }
      paint();
      list.scrollTop = at.y;
      go?.done?.();
      list.dataset.ok = '1';
    })();
    return wrap;
  }
  // 绑着的一本书：点书名换书（picker 给出换书的名单），平时下面就是条目
  function bookPeek(book, { swapping, onSwap, off, picker, back }) {
    const name = el('div', { className: 'xfw-peekname', onclick: () => onSwap(!swapping) }, [el('span', { textContent: book }), ico(swapping ? 'down' : 'swap')]);
    name.setAttribute('role', 'button');
    name.setAttribute('aria-label', `${book}，点一下换别的世界书`);
    return [
      el('div', { className: 'xfw-peekhead' + (swapping ? ' on' : '') }, [
        name,
        swapping ? el('span', { className: 'xfw-linego', textContent: '拿掉', onclick: off }) : null,
      ].filter(Boolean)),
      ...(swapping ? picker() : [entryPeek(book, back)]),
    ];
  }

  // ==========================================================
  //  第一页：世界书列表
  // ==========================================================
  async function mount(card) {
    card.innerHTML = '';
    const api = getApi();
    if (!api) {
      header(card, '世界书');
      card.append(el('div', { textContent: '没找到酒馆助手的世界书接口，请把酒馆助手更新到新版本再试', style: { opacity: '0.7' } }));
      return;
    }
    await showBookList(card, api, '');
  }
  // 从别的页签直接打开某一本
  async function openBook(card, name, back) {
    const api = getApi();
    if (!api) return mount(card);
    await showCategories(card, api, name, '', back);
  }

  // 从别的页签直接进某一条的设置，返回就回到来的地方
  async function openEntry(card, book, uid, back) {
    const api = getApi();
    if (!api) return mount(card);
    card.innerHTML = '';
    const dpage = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    card.append(dpage);
    await showDetail(dpage, api, book, uid, () => back());
  }

  // ---------- 世界书的标签：按用途分（文风、世界观……），角色卡自带的自动归到「角色卡」 ----------
  const TAG_KEY = 'book_tags_xf';
  const SEED_BOOK_TAGS = ['文风', '世界观', '行为矫正', 'NSFW'];
  function loadBookTags() {
    const es = ctx().extensionSettings;
    let s = es?.[TAG_KEY];
    if (!s || !Array.isArray(s.cats)) {
      s = { cats: SEED_BOOK_TAGS.map((n, i) => ({ id: 'bt' + i, name: n })), map: {} };
      if (es) {
        es[TAG_KEY] = s;
        ctx().saveSettingsDebounced?.();
      }
    }
    if (!s.map || typeof s.map !== 'object') s.map = {};
    if (!Array.isArray(s.card)) s.card = []; // 手动标成「角色卡自带」的世界书（认不出来的那些）
    if (!Array.isArray(s.keep)) s.keep = []; // 你标的里面，确认过「还在用、留着」的，不再提醒删
    return s;
  }
  function saveBookTags(s) {
    const es = ctx().extensionSettings;
    if (!es) return;
    es[TAG_KEY] = s;
    ctx().saveSettingsDebounced?.();
  }
  // 一本世界书绑在哪些地方（删之前提醒）
  async function usersOfBook(api, name) {
    const out = [];
    const list = ctx().characters || [];
    const cards = list.filter((c) => cardWorld(c) === name).map((c) => c.name);
    try {
      const wi = await stModule('scripts/world-info.js');
      const byFile = new Map(list.filter((c) => c && c.avatar).map((c) => [String(c.avatar).replace(/\.[^/.]+$/, ''), c]));
      for (const e of wi?.world_info?.charLore || []) if ((e.extraBooks || []).includes(name)) cards.push((byFile.get(e.name)?.name || e.name) + '（附加）');
    } catch (e) { /* 读不到附加的就算了 */ }
    if (cards.length) out.push(`角色卡 ${cards.slice(0, 3).join('、')}${cards.length > 3 ? ` 等 ${cards.length} 张` : ''}`);
    const pu = ctx().powerUserSettings || {};
    const ps = Object.entries(pu.persona_descriptions || {}).filter(([, d]) => d?.lorebook === name).map(([av]) => (pu.personas || {})[av] || av);
    if (ps.length) out.push(`人设 ${ps.slice(0, 3).join('、')}`);
    try {
      if (api.getGlobal && ((await api.getGlobal()) || []).includes(name)) out.push('全局');
    } catch (e) { /* 读不到全局就算了 */ }
    return out;
  }
  const TAB_KEY = 'xfw_book_tab';
  let bookTab = lsGet(TAB_KEY, 'card'); // card = 角色卡，none = 其他，别的 = 标签 id
  let bookEdit = false; // 「贴标签」模式：每行下面出现标签，点一下贴上 / 撕掉
  let tagEditing = null; // 正在改名的标签
  let orphanOpen = false; // 「没有卡在用」那一条展开看是哪几本
  let loreRun = null; // 正在一键导入卡里自带的世界书
  let frozen = null; // 贴标签模式下先把这一页的书定住，贴完不会马上从「其他」里消失，可以接着贴第二个
  let shallowFilled = false; // 卡没读全的，这次打开酒馆期间只补读一次
  async function showBookList(card, api, initialQuery) {
    card.innerHTML = '';
    header(card, '世界书');

    const searchInput = el('input', { className: 'text_pole', type: 'search', placeholder: '找一本世界书', value: initialQuery });
    const barBox = el('div', { style: { flexShrink: '0' } }, [toolBar(searchInput)]);
    card.append(barBox);
    const info = el('div', { className: 'xfw-quiet', style: { flexShrink: '0', padding: '0 2px', display: 'none' } });
    card.append(info);
    const list = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '160px' } });
    card.append(list);

    let names = [];
    let globals = [];
    let charWb = null; // { primary, additional } 或 null（没打开角色卡）
    const charName = currentCharName();
    let owners = new Map(); // 世界书 → 绑着它的角色卡名
    let personaOwners = new Map(); // 世界书 → 绑着它的人设名

    // 哪些世界书是某张角色卡 / 某个人设的：主世界书写在卡里，附加世界书在酒馆设置的 charLore 里，人设世界书在人设设置里
    async function loadOwners() {
      owners = new Map();
      personaOwners = new Map();
      const add = (m, book, who) => {
        if (!book) return;
        if (!m.has(book)) m.set(book, []);
        if (!m.get(book).includes(who)) m.get(book).push(who);
      };
      const list = ctx().characters || [];
      const byFile = new Map(list.filter((c) => c && c.avatar).map((c) => [String(c.avatar).replace(/\.[^/.]+$/, ''), c]));
      for (const c of list) {
        if (!c || !c.avatar) continue;
        const known = cardMeta(c); // 顺便把读全的卡记下来
        const w = c.data?.extensions?.world || known?.world;
        if (w) add(owners, w, c.name);
        else if (c.shallow && !known && names.includes(c.name)) add(owners, c.name, c.name); // 卡还没读过：同名的世界书多半是它自带的
      }
      try {
        const wi = await stModule('scripts/world-info.js');
        for (const e of wi?.world_info?.charLore || []) {
          const c = byFile.get(e.name);
          for (const b of e.extraBooks || []) add(owners, b, c ? c.name : e.name);
        }
      } catch (e) { /* 读不到附加世界书就只按主世界书分 */ }
      const pu = ctx().powerUserSettings || {};
      for (const [av, d] of Object.entries(pu.persona_descriptions || {})) {
        if (d && d.lorebook) add(personaOwners, d.lorebook, (pu.personas || {})[av] || av);
      }
    }

    // 酒馆开了「懒加载角色卡」时，卡里只有简要信息，不知道绑了哪本世界书：后台一张张读全，读完再归类
    let filling = null;
    async function fillShallow() {
      if (shallowFilled || typeof ctx().unshallowCharacter !== 'function') return;
      // 只读还没记下来的卡（第一次会多一些，以后只有新卡和改过的卡）
      const todo = (ctx().characters || []).filter((c) => c && c.shallow && !cardMeta(c));
      shallowFilled = true;
      if (!todo.length) return;
      filling = { done: 0, total: todo.length };
      render();
      for (const c of todo) {
        if (!card.isConnected) break;
        try {
          const i = (ctx().characters || []).indexOf(c);
          await ctx().unshallowCharacter(i);
          cardMeta((ctx().characters || [])[i]);
        } catch (e) { /* 这张读不到就算了 */ }
        filling.done++;
        if (filling.done % 15 === 0 && card.isConnected) {
          await loadOwners();
          render();
        }
      }
      filling = null;
      if (!card.isConnected) return;
      await loadOwners();
      render();
    }

    async function load() {
      names = (await api.names()) || [];
      await loadOwners();
      globals = api.getGlobal ? [...((await api.getGlobal()) || [])] : [];
      charWb = null;
      if (api.getChar) {
        try {
          const c = await api.getChar();
          if (c) charWb = { primary: c.primary || null, additional: [...(c.additional || [])] };
        } catch (e) {
          charWb = null;
        }
      }
    }

    async function toggleGlobal(name) {
      if (!api.setGlobal) return toast('warning', '你的酒馆助手版本不支持修改全局世界书');
      const next = globals.includes(name) ? globals.filter((n) => n !== name) : [...globals, name];
      try {
        await api.setGlobal(next);
        globals = next;
        toast('success', `${next.includes(name) ? '已设为全局' : '已取消全局'}：${name}`);
      } catch (e) {
        toast('error', '修改失败：' + errText(e));
      }
      render();
    }

    async function setCharRole(name, role) {
      if (!api.setChar) return toast('warning', '你的酒馆助手版本不支持修改角色世界书');
      if (!charWb) return toast('warning', '先打开一张角色卡');
      const cw = { primary: charWb.primary, additional: [...charWb.additional] };
      if (role === 'primary') {
        cw.primary = cw.primary === name ? null : name;
        cw.additional = cw.additional.filter((n) => n !== name);
      } else {
        cw.additional = cw.additional.includes(name) ? cw.additional.filter((n) => n !== name) : [...cw.additional, name];
        if (cw.primary === name) cw.primary = null;
      }
      try {
        await api.setChar(cw);
        charWb = cw;
        const msg =
          cw.primary === name ? '已设为本卡主世界书' : cw.additional.includes(name) ? '已设为本卡附加世界书' : '已从本卡解绑';
        toast('success', `${msg}：${name}`);
      } catch (e) {
        toast('error', '修改失败：' + errText(e));
      }
      render();
    }

    let bindOpen = ''; // 正铺开绑定开关的那本
    function bookRow(name, sub) {
      if (bookEdit) return tagRow(name, sub);
      const isGlobal = globals.includes(name);
      const isPrimary = !!charWb && charWb.primary === name;
      const isAdd = !!charWb && charWb.additional.includes(name);
      // 平时只写它现在绑在哪；点右边的小链条，才铺开三个开关
      const states = [isGlobal ? '全局' : '', isPrimary ? '主' : '', isAdd ? '附加' : ''].filter(Boolean);
      const canBind = api.setGlobal || (charWb && api.setChar);
      const open = bindOpen === name;
      const top = el('div', { className: 'xfw-line', onclick: () => showCategories(card, api, name, searchInput.value), style: { minHeight: '52px', borderTop: '0' } }, [
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { className: 'xfw-linev', textContent: name, style: { fontSize: '0.96em' } }),
          sub ? el('div', { className: 'xfw-quiet', style: { marginTop: '3px' } }, [sub]) : null,
        ]),
        ...states.map((t) => el('span', { className: 'xfw-state', textContent: t })),
        canBind ? icoBtn('link', '绑在哪', () => { bindOpen = open ? '' : name; render(); }, { on: open }) : null,
      ]);
      const flip = (t, on, fn) => chip(t, on, fn, { fontSize: '0.85em', padding: '5px 13px' });
      return el('div', { className: 'xfw-bookline' }, [top, open ? el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', padding: '0 0 13px' } }, [
        api.setGlobal ? flip('全局', isGlobal, () => toggleGlobal(name)) : null,
        charWb && api.setChar ? flip('本卡主世界书', isPrimary, () => setCharRole(name, 'primary')) : null,
        charWb && api.setChar ? flip('本卡附加', isAdd, () => setCharRole(name, 'additional')) : null,
      ]) : null]);
    }

    // 页签用的小标签（比绑定用的那种大一点）
    function tabChip(text, on, onClick, dashed) {
      return el('span', {
        textContent: text,
        onclick: (ev) => { ev.stopPropagation(); onClick(); },
        style: {
          fontSize: '0.85em', padding: '4px 11px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap', userSelect: 'none',
          border: `1px ${dashed && !on ? 'dashed' : 'solid'} var(--SmartThemeBorderColor, #666)`,
          background: on ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent', color: on ? 'var(--wbm-on-accent, #fff)' : 'inherit',
        },
      });
    }
    // 贴标签模式下的一行：书名 + 这本书的标签，点一下贴上 / 撕掉（可以贴好几个）
    function tagRow(name, sub) {
      const bt = loadBookTags();
      const on = bt.map[name] || [];
      const isCard = bt.card.includes(name);
      const flipCard = () => {
        bt.card = isCard ? bt.card.filter((x) => x !== name) : [...bt.card, name];
        if (!isCard) delete bt.map[name]; // 标成角色卡的就不再按用途分
        saveBookTags(bt);
        render();
      };
      const RED = '#d6282f';
      const cardChip = el('span', {
        textContent: isCard ? '✓ 是角色卡的' : '这是角色卡',
        onclick: (ev) => { ev.stopPropagation(); flipCard(); },
        style: { fontSize: '0.85em', padding: '4px 11px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap', userSelect: 'none',
          border: `1px solid ${RED}`, color: isCard ? '#fff' : RED, background: isCard ? RED : 'transparent' },
      });
      const flip = (id) => {
        const next = on.includes(id) ? on.filter((x) => x !== id) : [...on, id];
        if (next.length) bt.map[name] = next;
        else delete bt.map[name];
        saveBookTags(bt);
        render();
      };
      return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '9px 2px', borderBottom: '1px solid var(--SmartThemeBorderColor, #444)' } }, [
        el('div', { style: { minWidth: '0' } }, [
          el('div', { textContent: name, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
          sub ? el('div', { textContent: sub, style: { fontSize: '0.75em', opacity: '0.6', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }) : null,
        ]),
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
          ...(isCard ? [el('span', { textContent: '会放进「角色卡」，不用再贴标签', style: { fontSize: '0.8em', opacity: '0.6', alignSelf: 'center' } })] : bt.cats.map((c) => tabChip(c.name, on.includes(c.id), () => flip(c.id)))),
          cardChip,
        ]),
      ]);
    }
    // 管理标签：加新的、点一个改名或删掉
    function tagManager(bt) {
      const wrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px', margin: '0 0 6px', borderRadius: '10px', border: '1px dashed var(--SmartThemeBorderColor, #666)' } });
      wrap.append(el('div', { textContent: '这里只列你后加的世界书。点书下面的标签贴上 / 撕掉；没认出来的角色卡世界书，点红色的「这是角色卡」。点这里的标签能改名、删掉：', style: { fontSize: '0.8em', opacity: '0.7' } }));
      const row = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } });
      for (const c of bt.cats) row.append(tabChip(c.name, tagEditing === c.id, () => { tagEditing = tagEditing === c.id ? null : c.id; render(); }));
      const addBox = el('input', { className: 'text_pole', placeholder: '＋ 新标签', style: { width: '7em', margin: '0', padding: '3px 9px', fontSize: '0.85em', borderRadius: '999px' } });
      const doAdd = () => {
        const v = addBox.value.trim();
        addBox.value = ''; // 回车和失焦都会触发，清空了第二次就不会再加
        if (!v) return;
        if (bt.cats.some((c) => c.name === v)) return toast('warning', `已经有「${v}」了`);
        bt.cats.push({ id: 'bt' + Date.now().toString(36), name: v });
        saveBookTags(bt);
        render();
      };
      addBox.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') doAdd(); });
      addBox.addEventListener('change', doAdd);
      row.append(addBox);
      wrap.append(row);
      const c = bt.cats.find((x) => x.id === tagEditing);
      if (c) {
        const inp = el('input', { className: 'text_pole', value: c.name, style: { flex: '1', minWidth: '0', margin: '0' } });
        const n = Object.values(bt.map).filter((l) => l.includes(c.id)).length;
        wrap.append(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
          inp,
          btn('改名', () => {
            const v = inp.value.trim();
            if (!v || v === c.name) return;
            if (bt.cats.some((x) => x !== c && x.name === v)) return toast('warning', `已经有「${v}」了`);
            c.name = v;
            saveBookTags(bt);
            tagEditing = null;
            render();
          }, { padding: '4px 10px' }),
          btn('删掉', async () => {
            if (n && !(await askConfirm(`删掉标签「${c.name}」？`, [`${n} 本世界书贴着它，会一起撕下来（世界书本身不受影响）。`]))) return;
            bt.cats = bt.cats.filter((x) => x !== c);
            for (const k of Object.keys(bt.map)) {
              bt.map[k] = bt.map[k].filter((x) => x !== c.id);
              if (!bt.map[k].length) delete bt.map[k];
            }
            saveBookTags(bt);
            tagEditing = null;
            if (bookTab === c.id) bookTab = 'card';
            render();
          }, { padding: '4px 10px' }),
        ]));
      }
      return wrap;
    }

    function render() {
      const q = searchInput.value.trim().toLowerCase();
      const match = (n) => !q || n.toLowerCase().includes(q);
      const charBooks = charWb ? [charWb.primary, ...charWb.additional].filter((n) => n && names.includes(n)) : [];
      const globalBooks = globals.filter((n) => names.includes(n) && !charBooks.includes(n));
      const bt = loadBookTags();
      for (const k of Object.keys(bt.map)) if (!names.includes(k)) delete bt.map[k];
      const tagsOf = (n) => (bt.map[n] || []).filter((id) => bt.cats.some((c) => c.id === id));
      bt.card = bt.card.filter((n) => names.includes(n));
      bt.keep = bt.keep.filter((n) => bt.card.includes(n));
      const isCardBook = (n) => owners.has(n) || bt.card.includes(n);
      const whoText = (pre, list) => (list && list.length ? `${pre}${list.slice(0, 2).join('、')}${list.length > 2 ? ` 等 ${list.length} 个` : ''}` : '');
      const subOf = (n) => {
        if (!owners.has(n) && bt.card.includes(n)) {
          // 手动标的：可以在这里取消
          if (bookEdit) return '你标的角色卡世界书';
          const kept = bt.keep.includes(n);
          const undo = linkText('不是', () => {
            bt.card = bt.card.filter((x) => x !== n);
            bt.keep = bt.keep.filter((x) => x !== n);
            saveBookTags(bt);
            render();
          });
          Object.assign(undo.style, { fontSize: '1.2em', padding: '2px 6px' }); // 小字里的链接太小，放大一点好点
          return el('span', {}, [kept ? '你标的 · 还在用 · ' : '你标的角色卡世界书 · ', undo]);
        }
        return [whoText('', owners.get(n)), whoText('人设 ', personaOwners.get(n))].filter(Boolean).join(' · ');
      };
      const sorted = [...names].sort((a2, b2) => a2.localeCompare(b2, 'zh'));
      // 页签：角色卡（绑在某张卡上的，自动）/ 每个标签 / 其他（不是角色卡的、也没贴标签）
      const tabs = [
        ['card', '角色卡', sorted.filter((n) => isCardBook(n))],
        ...bt.cats.map((c) => [c.id, c.name, sorted.filter((n) => tagsOf(n).includes(c.id))]),
        ['none', '其他', sorted.filter((n) => !isCardBook(n) && !tagsOf(n).length)],
      ];
      if (!tabs.some((t) => t[0] === bookTab)) bookTab = 'card';

      searchInput.placeholder = `找一找这 ${names.length} 本世界书`;
      info.textContent = [charWb ? '' : '现在没打开角色卡，只能设全局', filling ? `小兔在读新卡 ${filling.done}/${filling.total}${filling.total > 30 ? '（读过的会记住，下次不用再读）' : ''}` : ''].filter(Boolean).join(' · ');
      info.style.display = info.textContent ? '' : 'none';
      for (const x of [...barBox.querySelectorAll('.xfw-icobtn')]) x.remove();
      barBox.firstElementChild.append(icoBtn('tag', bookEdit ? '贴好了' : '给世界书贴标签', () => {
        bookEdit = !bookEdit;
        tagEditing = null;
        frozen = null;
        if (bookEdit && bookTab === 'card') bookTab = 'none';
        render();
      }, { on: bookEdit }));

      const scroll = list.scrollTop;
      list.innerHTML = '';
      let shown = 0;
      // 正在用的：本卡绑定、全局
      if (!bookEdit) {
        for (const [title, books] of [[`${charName || '这张卡'}绑着的`, charBooks], ['全局开着的', globalBooks]]) {
          const vis = books.filter(match);
          if (!vis.length) continue;
          list.append(secHead(title, vis.length));
          for (const n of vis) list.append(bookRow(n));
          shown += vis.length;
        }
      }
      // 页签行
      const tabRow = el('div', { className: 'wbm-booktabs xfw-tabline', style: { alignItems: 'center', padding: '18px 0 4px' } });
      for (const [k, label, books] of tabs) {
        if (bookEdit && k === 'card') continue; // 角色卡自带的不用贴标签
        tabRow.append(tabChip(`${label} ${q ? books.filter(match).length : books.length}`, !q && bookTab === k, () => {
          bookTab = k;
          lsSet(TAB_KEY, k);
          tagEditing = null;
          frozen = null;
          render();
          list.scrollTop = 0;
        }));
      }
      if (bookEdit) tabRow.append(tabChip('✓ 贴好了', true, () => {
        bookEdit = false;
        tagEditing = null;
        frozen = null;
        render();
      }));
      if (!q || bookEdit) list.append(tabRow);
      if (bookEdit) list.append(tagManager(bt));
      const above = new Set(bookEdit ? [] : [...charBooks, ...globalBooks]); // 上面已经列过的，下面不再列一遍
      // 搜索时不分页签，搜到的全列出来
      let cur = q ? sorted.filter(match) : tabs.find((t) => t[0] === bookTab)[2];
      if (bookEdit) cur = cur.filter((n) => !isCardBook(n)); // 贴标签时只列后加的，角色卡自带的不出现
      if (bookEdit && !q) {
        if (!frozen || frozen.tab !== bookTab) frozen = { tab: bookTab, list: cur };
        cur = frozen.list.filter((n) => names.includes(n));
      }
      if (q) {
        cur = cur.filter((n) => !above.has(n));
        if (cur.length) list.append(secHead('搜到', cur.length));
      }
      if (!q && !bookEdit && bookTab === 'card') {
        // 卡里自带、但还没导成世界书的（酒馆要打开卡点「导入」才会有）：一键全导进来
        const allNames = [...names, ...loreMade];
        const lack = (ctx().characters || []).filter((c) => c && c.avatar && loreMissing(c, allNames));
        if (lack.length || loreRun) {
          const lb = el('div', { className: 'wbm-lorebar', style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', margin: '0 0 4px', borderRadius: '10px', border: '1px dashed var(--SmartThemeQuoteColor, #c8885a)' } });
          if (loreRun) {
            lb.append(bunSay(`小兔在搬卡里的世界书 ${loreRun.done} / ${loreRun.total}…`, { flex: '1', fontSize: '0.8em' }));
          } else {
            lb.append(
              bunSay(`${lack.length} 张卡自带的世界书还没搬进来${filling ? '（卡还没读完，数字可能还会变）' : ''}`, { flex: '1', minWidth: '0', fontSize: '0.8em', opacity: '0.85' }),
              btn('全部导入', async () => {
                loreRun = { done: 0, total: lack.length, ok: 0, fail: [] };
                render();
                const nm = [...allNames];
                for (const c of lack) {
                  try {
                    if ((await importCardLore(c.avatar, nm)) === 'made') loreRun.ok++;
                  } catch (e) {
                    loreRun.fail.push(`${c.name}：${errText(e)}`);
                  }
                  loreRun.done++;
                  if (loreRun.done % 3 === 0 && card.isConnected) render();
                }
                const r = loreRun;
                loreRun = null;
                toast(r.fail.length ? 'warning' : 'success', `搬好 ${r.ok} 本世界书，都绑回各自的卡上啦${r.fail.length ? `；${r.fail.length} 张没搬成：${r.fail.slice(0, 2).join('；')}` : ''}`);
                if (r.ok && loreNeedsReload) toast('info', '重进一次酒馆，这些世界书里才看得到内容');
                await load();
                render();
              }, { padding: '4px 10px', flexShrink: '0' }),
            );
          }
          list.append(lb);
        }
        // 你手动标的：多半是卡已经删了、世界书还留着的（确认过「留着」的不再提醒）
        const orphans = cur.filter((n) => !owners.has(n) && !personaOwners.has(n) && !globals.includes(n) && !bt.keep.includes(n));
        if (orphans.length) {
          const keep = (list) => {
            bt.keep = [...new Set([...bt.keep, ...list])];
            saveBookTags(bt);
            toast('success', list.length > 1 ? `${list.length} 本都留着，不会再提醒了` : `「${list[0]}」留着，不会再提醒了`);
            render();
          };
          const drop = async (list) => {
            const shown = list.slice(0, 8).map((n) => `「${escHtml(n)}」`).join('、') + (list.length > 8 ? ` 等 ${list.length} 本` : '');
            if (!(await askConfirm(`删除这 ${list.length} 本世界书？`, [shown, '<b>删了就找不回来了。</b>']))) return;
            let ok = 0;
            for (const n of list) {
              try {
                if (await deleteBook(n)) {
                  ok++;
                  bt.card = bt.card.filter((x) => x !== n);
                  delete bt.map[n];
                }
              } catch (e) { /* 这本没删掉，接着删下一本 */ }
            }
            saveBookTags(bt);
            toast(ok === list.length ? 'success' : 'warning', `删掉了 ${ok} 本${ok < list.length ? `，${list.length - ok} 本没删掉` : ''}`);
            await load();
            render();
          };
          const box = el('div', { className: 'wbm-orphans', style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 10px', margin: '0 0 4px', borderRadius: '10px', border: '1px dashed var(--SmartThemeBorderColor, #666)' } });
          box.append(el('div', { style: { fontSize: '0.8em', opacity: '0.75' } }, [
            `小兔发现 ${orphans.length} 本你标过的书，现在没有卡在用（多半是卡删了）。还要的点「留着」，就不再提醒。 `,
            linkText(orphanOpen ? '收起' : '看看是哪几本', () => { orphanOpen = !orphanOpen; render(); }),
          ]));
          if (orphanOpen) {
            for (const n of orphans) {
              box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
                el('span', { textContent: n, style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.9em' } }),
                tabChip('留着', false, () => keep([n])),
                tabChip('删掉', false, () => drop([n])),
              ]));
            }
          }
          box.append(el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } }, [
            btn('都留着', () => keep(orphans), { padding: '4px 10px' }),
            btn('全部删掉', () => drop(orphans), { padding: '4px 10px' }),
          ]));
          list.append(box);
        }
      }
      for (const n of cur) if (!above.has(n)) list.append(bookRow(n, subOf(n)));
      const dup = cur.filter((n) => above.has(n)).length;
      if (dup && !q) list.append(el('div', { className: 'xfw-quiet', textContent: `另外 ${dup} 本正在用，列在最上面了`, style: { padding: '12px 2px' } }));
      shown += cur.length;
      if (!q && !cur.length) {
        list.append(bunSay(bookTab === 'card' ? (filling ? '小兔在读角色卡，读完就知道哪些书是卡自带的…' : '没有绑在角色卡上的世界书') : bookTab === 'none' ? '都分好啦～' : '这个标签下还没有世界书：点「🏷 贴标签」去贴',
          { opacity: '0.7', padding: '8px 2px', fontSize: '0.9em' }));
        shown++;
      }
      if (!shown) list.append(asEmpty(el('div', { textContent: '没有匹配的世界书', style: { opacity: '0.7', padding: '8px 2px' } })));
      list.scrollTop = scroll;
    }

    searchInput.addEventListener('input', render);
    list.append(bunSay('小兔在找…', { opacity: '0.6' }));
    try {
      await load();
    } catch (e) {
      list.innerHTML = '';
      list.append(el('div', { textContent: '读取失败：' + errText(e) }));
      return;
    }
    render();
    fillShallow();
  }

  // ==========================================================
  //  第二页：某本世界书的分类开关
  // ==========================================================
  async function showCategories(card, api, book, backQuery, backFn) {
    card.innerHTML = '';
    const page = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    card.append(page);
    const store = loadStore();
    store.presets = store.presets || {};
    store.marks = store.marks || {};
    store.lastBook = book;
    saveStore(store);

    let entries = [];
    let desired = new Map();
    let grouped = { flat: true, groups: [] };
    const expanded = new Set();
    const seen = new Set(); // 展开看内容的条目
    let query = '';
    const markOf = () => (book in store.marks ? store.marks[book] : DEFAULT_MARK);

    const removeBook = async () => {
      const users = await usersOfBook(api, book);
      const lines = [
        users.length ? `它还绑在：${escHtml(users.join('；'))}。删掉以后这些地方就没有这本书了。` : '没有角色卡、人设或全局在用它。',
        '<b>删了就找不回来了。</b>',
      ];
      if (!(await askConfirm(`删除世界书「${book}」？`, lines))) return;
      try {
        if (!(await deleteBook(book))) throw new Error('酒馆没有删掉');
        const bt = loadBookTags();
        delete bt.map[book];
        bt.card = bt.card.filter((x) => x !== book);
        saveBookTags(bt);
        toast('success', `已删除世界书：${book}`);
        showBookList(card, api, backQuery || '');
      } catch (e) {
        toast('error', '删除失败：' + errText(e));
      }
    };
    header(page, book, backFn || (() => showBookList(card, api, backQuery)));

    const markInput = el('input', {
      className: 'text_pole', value: markOf(), placeholder: '留空就不分类',
      title: '标题里含有这段文字的条目会被当作分类分隔线；留空就逐条显示',
    });
    markInput.addEventListener('change', () => {
      store.marks[book] = markInput.value.trim();
      saveStore(store);
      regroup();
      render();
    });
    const searchInput = el('input', { className: 'text_pole', placeholder: '找一条', type: 'search' });
    searchInput.addEventListener('input', () => {
      query = searchInput.value.trim();
      render();
    });
    const presetSelect = el('select', { className: 'text_pole' });
    // 上面两格：开关方案（点了弹手机自己的选择框）、分类用的分隔标记（直接打字改）
    const schemeCell = quadCell('box', '开关方案', '', '');
    schemeCell.append(presetSelect);
    const markCell = quadCell('tag', '分类标记', '', '', () => markInput.focus());
    markCell.querySelector('.xfw-cellv').remove();
    markCell.append(markInput);
    const paintScheme = () => {
      const v = schemeCell.querySelector('.xfw-cellv');
      v.textContent = presetSelect.value || presetSelect.options[0]?.textContent || '';
      v.classList.toggle('none', !presetSelect.value);
    };
    let moreOn = false;
    const moreBox = el('div', { style: { display: 'none', gap: '18px', flexWrap: 'wrap', padding: '2px 2px 4px', flexShrink: '0' } }, [
      linkText('存成方案', () => savePreset()),
      linkText('删掉这个方案', () => deletePreset()),
      linkText('删除这本世界书', removeBook),
    ]);
    for (const x of moreBox.children) x.style.fontSize = '0.88em';
    moreBox.lastChild.style.color = '#d6282f';
    const moreBtn = icoBtn('dots', '方案和删除', () => {
      moreOn = !moreOn;
      moreBox.style.display = moreOn ? 'flex' : 'none';
      moreBtn.classList.toggle('on', moreOn);
    });
    page.append(el('div', { className: 'xfw-quad' }, [schemeCell, markCell]), toolBar(searchInput, [moreBtn]), moreBox);

    const info = el('span');
    const infoRow = el('div', { className: 'xfw-sec', style: { padding: '2px 2px 0' } }, [info, el('i'), linkText('全开', () => setMany(visibleItems(), true)), linkText('全关', () => setMany(visibleItems(), false))]);
    for (const x of infoRow.children) if (x !== info && x.tagName === 'SPAN') Object.assign(x.style, { fontSize: '1em', padding: '2px 4px' });
    page.append(infoRow);
    const list = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '140px', display: 'flex', flexDirection: 'column' } });
    page.append(list);

    // 有改动才出现的底栏：还原 / 应用
    const applyBtn = el('div', { className: 'xfw-main', onclick: () => applyChanges() });
    const foot = el('div', { className: 'xfw-foot', style: { display: 'none' } }, [
      el('div', { className: 'xfw-side', textContent: '还原', style: { padding: '0 22px' }, onclick: () => { desired = new Map(entries.map((e) => [e.uid, e.enabled])); render(); } }),
      applyBtn,
    ]);
    page.append(foot);

    async function reload(keepPending = false, skipUid = null) {
      const prev = keepPending ? pendingChanges() : new Map();
      const scroll = list.scrollTop;
      list.innerHTML = '';
      list.append(bunSay('小兔在找…', { opacity: '0.6' }));
      try {
        entries = await api.read(book);
      } catch (e) {
        list.innerHTML = '';
        list.append(el('div', { textContent: '读取失败：' + errText(e) }));
        return;
      }
      desired = new Map(entries.map((e) => [e.uid, e.enabled]));
      for (const [uid, v] of prev) if (uid !== skipUid && desired.has(uid)) desired.set(uid, v);
      regroup();
      refreshPresetSelect();
      render();
      if (keepPending) list.scrollTop = scroll;
    }

    function regroup() {
      grouped = groupEntries(entries, markOf());
      if (grouped.flat) expanded.add('全部条目');
    }

    const stateOf = (items) => {
      const on = items.filter((i) => desired.get(i.uid)).length;
      return on === 0 ? false : on === items.length ? true : 'mixed';
    };
    const matches = (item) => !query || item.title.includes(query);
    const visibleItems = () => grouped.groups.flatMap((g) => g.items.filter(matches));

    function setMany(items, value) {
      for (const i of items) desired.set(i.uid, value);
      render();
    }

    function pendingChanges() {
      const map = new Map();
      for (const g of grouped.groups)
        for (const i of g.items) if (desired.get(i.uid) !== i.enabled) map.set(i.uid, desired.get(i.uid));
      return map;
    }

    function render() {
      const scroll = list.scrollTop;
      list.innerHTML = '';
      const total = grouped.groups.reduce((n, g) => n + g.items.length, 0);
      const onN = grouped.groups.reduce((n, g) => n + g.items.filter((i) => desired.get(i.uid)).length, 0);
      info.textContent = `开着 ${onN} / ${total} 条${grouped.flat ? '' : ` · ${grouped.groups.length} 个分类`}`;

      for (const g of grouped.groups) {
        const items = g.items.filter(matches);
        if (query && !items.length) continue;
        const open = expanded.has(g.name) || !!query;

        if (!grouped.flat) {
          const on = g.items.filter((i) => desired.get(i.uid)).length;
          const box = checkbox(stateOf(items));
          box.addEventListener('change', () => setMany(items, box.checked));
          const toggleOpen = () => {
            if (expanded.has(g.name)) expanded.delete(g.name);
            else expanded.add(g.name);
            render();
          };
          list.append(
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', minHeight: '50px', flexShrink: '0', borderTop: '1px solid var(--SmartThemeBorderColor, #444)' } }, [
              box,
              el('span', { textContent: g.name, onclick: toggleOpen, style: { flex: '1', cursor: 'pointer', fontWeight: '600', padding: '12px 0', minWidth: '0', wordBreak: 'break-word' } }),
              el('span', { className: 'xfw-liner', textContent: `${on}/${g.items.length}`, onclick: toggleOpen }),
              (() => { const a = ico('down'); a.addEventListener('click', toggleOpen); Object.assign(a.style, { width: '1em', height: '1em', opacity: '0.45', cursor: 'pointer', transform: open ? 'rotate(180deg)' : '' }); return a; })(),
            ]),
          );
        }

        if (!open) continue;
        for (const i of items) {
          list.append(entryRow(i, {
            on: desired.get(i.uid), indent: !grouped.flat, changed: desired.get(i.uid) !== i.enabled, seen,
            onSwitch: (v) => { desired.set(i.uid, v); render(); }, onDetail: () => openDetail(i.uid),
          }));
        }
      }
      if (!list.childElementCount)
        list.append(asEmpty(el('div', { textContent: query ? '没有匹配的条目' : '这本世界书里没有条目', style: { opacity: '0.7' } })));
      // 列表最底下：删掉整本世界书
      if (!query) {
        list.append(el('div', { className: 'xfw-dangerline', textContent: '删除这本世界书', onclick: removeBook }));
      }

      const n = pendingChanges().size;
      applyBtn.textContent = `应用 ${n} 处改动`;
      foot.style.display = n ? '' : 'none';
      list.scrollTop = scroll;
    }

    async function applyChanges() {
      const map = pendingChanges();
      if (!map.size) return toast('info', '没有改动');
      try {
        await api.setEnabled(book, map);
        toast('success', `改好 ${map.size} 条啦`);
        await reload();
      } catch (e) {
        console.error(e);
        toast('error', '更新失败：' + errText(e));
      }
    }

    // 方案：按条目标题记录开关状态
    function refreshPresetSelect() {
      presetSelect.innerHTML = '';
      const all = Object.keys(store.presets[book] || {});
      presetSelect.append(el('option', { value: '', textContent: all.length ? '选一个方案' : '还没存过方案' }));
      for (const name of all) presetSelect.append(el('option', { value: name, textContent: name }));
      paintScheme();
    }
    presetSelect.addEventListener('change', () => {
      const preset = (store.presets[book] || {})[presetSelect.value];
      paintScheme();
      if (!preset) return;
      for (const g of grouped.groups) for (const i of g.items) if (i.title in preset) desired.set(i.uid, !!preset[i.title]);
      render();
      toast('info', `已载入方案「${presetSelect.value}」，点「应用」生效`);
    });

    async function savePreset() {
      const name = ((await askInput('给这个方案起个名字：', '')) || '').trim();
      if (!name) return;
      const snapshot = {};
      for (const g of grouped.groups) for (const i of g.items) snapshot[i.title] = !!desired.get(i.uid);
      store.presets[book] = store.presets[book] || {};
      store.presets[book][name] = snapshot;
      saveStore(store);
      refreshPresetSelect();
      presetSelect.value = name;
      paintScheme();
      toast('success', `方案「${name}」已保存`);
    }

    async function deletePreset() {
      const name = presetSelect.value;
      if (!name) return toast('warning', '先选一个方案，再删它');
      if (!(await askConfirm(`删除方案「${name}」？`, ['只删掉存下来的这组开关，世界书本身不受影响。']))) return;
      delete store.presets[book][name];
      saveStore(store);
      refreshPresetSelect();
      toast('success', '已删除');
    }

    // 第三页：条目详情（盖在分类页上面，返回时分类页的展开、滚动位置和没应用的勾选都还在）
    async function openDetail(uid) {
      page.style.display = 'none';
      const dpage = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
      card.append(dpage);
      const back = async (saved, enabledSaved) => {
        dpage.remove();
        page.style.display = 'flex';
        if (saved) await reload(true, enabledSaved ? uid : null);
      };
      await showDetail(dpage, api, book, uid, back);
    }

    await reload();
  }

  // ==========================================================
  //  第三页：条目详情，可以直接修改并保存
  // ==========================================================
  const POS_OPTIONS = [
    ['before_character_definition', '角色定义之前'],
    ['after_character_definition', '角色定义之后'],
    ['before_example_messages', '示例消息之前'],
    ['after_example_messages', '示例消息之后'],
    ['before_author_note', '作者注释之前'],
    ['after_author_note', '作者注释之后'],
    ['at_depth:system', '@D ⚙ 系统'],
    ['at_depth:user', '@D 👤 用户'],
    ['at_depth:assistant', '@D 🤖 AI'],
  ];
  const TYPE_OPTIONS = [['constant', '🔵 常驻'], ['selective', '🟢 关键词'], ['vectorized', '🔗 向量']];
  const LOGIC_OPTIONS = [['and_any', '与任意'], ['and_all', '与所有'], ['not_any', '非任何'], ['not_all', '非所有']];

  function selectBox(options, value) {
    const s = el('select', { className: 'text_pole', style: { margin: '0', width: '100%', minWidth: '0' } });
    const opts = options.some(([v]) => v === value) ? options : [...options, [value, value]]; // 认不出的值原样保留
    for (const [v, t] of opts) s.append(el('option', { value: v, textContent: t }));
    s.value = value;
    return s;
  }
  function field(label, control, hint) {
    return el('label', { style: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' } }, [
      el('span', { textContent: label, style: { fontSize: '0.82em', opacity: '0.75' } }),
      control,
      hint ? el('span', { textContent: hint, style: { fontSize: '0.75em', opacity: '0.55' } }) : null,
    ]);
  }
  const row = (cols, children) =>
    el('div', { style: { display: 'grid', gridTemplateColumns: cols, gap: '8px', alignItems: 'end' } }, children);
  const textInput = (value, extra = {}) =>
    el('input', {
      className: 'text_pole', value, ...extra,
      style: { margin: '0', width: '100%', boxSizing: 'border-box', minWidth: '0' },
    });
  const numInput = (value, placeholder = '') => textInput(value, { type: 'text', inputMode: 'numeric', placeholder });
  function textArea(value, rows) {
    const t = el('textarea', {
      className: 'text_pole', rows,
      style: { margin: '0', width: '100%', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.5', fontFamily: 'inherit' },
    });
    t.value = value;
    return t;
  }
  function tick(label, checked) {
    const box = checkbox(checked);
    const node = el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.9em' } }, [
      box,
      el('span', { textContent: label }),
    ]);
    return { box, node };
  }

  async function showDetail(dpage, api, book, uid, back) {
    let dirtyCount = 0;
    header(dpage, '条目详情', async () => {
      if (dirtyCount && !(await askConfirm('有修改还没保存', ['直接返回的话，改的内容就不要了。']))) return;
      back(false);
    });
    const form = el('div', {
      className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '10px', padding: '2px' },
    });
    dpage.append(form);
    const saveBtn = btn('保存', save, { fontWeight: 'bold' });
    dpage.append(
      el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } }, [btn('还原', () => fill()), saveBtn]),
    );

    form.append(bunSay('小兔在找…', { opacity: '0.6' }));
    let d;
    try {
      d = await api.detail(book, uid);
    } catch (e) {
      form.innerHTML = '';
      form.append(el('div', { textContent: '读取失败：' + errText(e) }));
      return;
    }
    if (!d) {
      form.innerHTML = '';
      form.append(el('div', { textContent: '找不到这条条目，可能已经被删掉了' }));
      return;
    }

    // 表单里的显示格式：数字变成文字，没设置是空字符串，关键词一行一个
    const orig = {
      title: d.title, enabled: d.enabled, type: d.type, keys: d.keys.join(', '), keys2: d.keys2.join(', '),
      logic: d.logic, posv: d.posv, depth: String(d.depth), order: String(d.order), prob: String(d.prob),
      sticky: d.sticky == null ? '' : String(d.sticky), cooldown: d.cooldown == null ? '' : String(d.cooldown),
      delay: d.delay == null ? '' : String(d.delay), noIn: d.noIn, noOut: d.noOut, content: d.content,
    };
    let c = {}; // 各个输入框

    const current = () => ({
      title: c.title.value, enabled: c.enabled.box.checked, type: c.type.value, keys: c.keys.value,
      keys2: c.keys2.value, logic: c.logic.value, posv: c.posv.value, depth: c.depth.value.trim(),
      order: c.order.value.trim(), prob: c.prob.value.trim(), sticky: c.sticky.value.trim(),
      cooldown: c.cooldown.value.trim(), delay: c.delay.value.trim(), noIn: c.noIn.box.checked,
      noOut: c.noOut.box.checked, content: c.content.value,
    });
    const changedKeys = () => {
      const cur = current();
      return Object.keys(orig).filter((k) => cur[k] !== orig[k]);
    };
    function refresh() {
      dirtyCount = changedKeys().length;
      saveBtn.textContent = dirtyCount ? `保存（${dirtyCount}）` : '保存';
      const atDepth = c.posv.value.startsWith('at_depth');
      c.depth.disabled = !atDepth;
      c.depth.style.opacity = atDepth ? '1' : '0.45';
      c.count.textContent = `${c.content.value.length} 字`;
    }

    function fill() {
      form.innerHTML = '';
      c = {
        title: textInput(orig.title),
        enabled: tick('启用', orig.enabled),
        type: selectBox(TYPE_OPTIONS, orig.type),
        keys: textArea(orig.keys, 3),
        keys2: textArea(orig.keys2, 1),
        logic: selectBox(LOGIC_OPTIONS, orig.logic),
        posv: selectBox(POS_OPTIONS, orig.posv),
        depth: numInput(orig.depth),
        order: numInput(orig.order),
        prob: numInput(orig.prob),
        sticky: numInput(orig.sticky, '不设'),
        cooldown: numInput(orig.cooldown, '不设'),
        delay: numInput(orig.delay, '不设'),
        noIn: tick('不可被递归激活', orig.noIn),
        noOut: tick('防止进一步递归', orig.noOut),
        content: textArea(orig.content, 10),
        count: el('span', { style: { fontSize: '0.75em', opacity: '0.55' } }),
      };
      form.append(
        field('标题', c.title),
        row('auto 1fr', [c.enabled.node, field('触发方式', c.type)]),
        field('主要关键词', c.keys, '用英文逗号隔开；不小心打成中文逗号也能认出来'),
        row('1fr 96px', [field('次要关键词', c.keys2), field('逻辑', c.logic)]),
        row('1fr 64px', [field('插入位置', c.posv), field('深度', c.depth)]),
        row('1fr 1fr', [field('顺序', c.order), field('触发概率 %', c.prob)]),
        row('1fr 1fr 1fr', [field('粘性', c.sticky), field('冷却', c.cooldown), field('延迟', c.delay)]),
        el('div', { style: { display: 'flex', gap: '14px', flexWrap: 'wrap' } }, [c.noIn.node, c.noOut.node]),
        contentField('内容', c.content, c.count, orig.title || '内容'),
      );
      refresh();
    }
    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);

    async function save() {
      const keys = changedKeys();
      if (!keys.length) return toast('info', '没有改动');
      const cur = current();
      const patch = {};
      for (const k of keys) {
        const v = cur[k];
        if (k === 'keys' || k === 'keys2') patch[k] = parseKeys(v);
        else if (['depth', 'order', 'prob'].includes(k)) {
          if (!/^-?\d+$/.test(v)) return toast('warning', '深度、顺序、触发概率要填整数');
          patch[k] = Number(v);
        } else if (['sticky', 'cooldown', 'delay'].includes(k)) {
          if (v && !/^\d+$/.test(v)) return toast('warning', '粘性、冷却、延迟要填整数，或者留空');
          patch[k] = v ? Number(v) : null;
        } else patch[k] = v;
      }
      try {
        await api.saveDetail(book, uid, patch);
        toast('success', `存好 ${keys.length} 处修改啦`);
      } catch (e) {
        console.error(e);
        return toast('error', '保存失败：' + errText(e));
      }
      back(true, 'enabled' in patch);
    }

    fill();
  }

  return { mount, openBook, openEntry, api: getApi, entryPeek, bookPeek, entryRow };
});

// ==========================================================
//  页签：预设（聊天补全预设：切换、条目开关、开关方案、删除）
//  · 条目按柏宝箱的分组排；柏宝箱的「分组供电」也能在这里开关
// ==========================================================
const Presets = safeModule('预设', () => {
  const STORE_KEY = 'xf_workbench';
  const oai = () => ctx().chatCompletionSettings || null;
  const mgr = () => {
    try {
      return ctx().getPresetManager?.('openai') || null;
    } catch (e) {
      return null;
    }
  };
  const isChatCompletion = () => {
    const api = ctx().mainApi;
    return !api || api === 'openai';
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cssId = (s) => (P.CSS?.escape ? P.CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'));

  async function promptManager() {
    const m = await stModule('scripts/openai.js');
    const pm = m?.promptManager;
    return pm && typeof pm.getPromptOrderForCharacter === 'function' ? pm : null;
  }
  // 当前预设的条目（按预设里的顺序）
  async function readEntries() {
    const pm = await promptManager();
    if (!pm) return null;
    const order = pm.getPromptOrderForCharacter(pm.activeCharacter) || [];
    return order.filter((e) => e && e.identifier).map((e, i) => {
      const pr = pm.getPromptById?.(e.identifier) || { identifier: e.identifier };
      let locked = false;
      try {
        locked = typeof pm.isPromptToggleAllowed === 'function' ? !pm.isPromptToggleAllowed(pr) : false;
      } catch (err) { /* 当成能开关 */ }
      return { id: e.identifier, name: String(pr.name || e.identifier), enabled: e.enabled !== false, marker: !!pr.marker, locked, order: i };
    });
  }

  // ---------- 柏宝箱的分组 ----------
  // 分组存在预设的扩展字段里：baibaiToolkit.presetPromptGroups = { groups: [{ id, name, order, enabled }], prompts: { 条目: { groupId } } }
  function readGroups() {
    const g = oai()?.extensions?.baibaiToolkit?.presetPromptGroups;
    if (!g || !Array.isArray(g.groups) || !g.groups.length) return null;
    const groups = g.groups.filter((x) => x && x.id)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
      .map((x) => ({ id: String(x.id), name: String(x.name || '未命名分组'), powered: x.enabled !== false }));
    const of = {};
    for (const [pid, meta] of Object.entries(g.prompts || {})) if (meta?.groupId) of[pid] = String(meta.groupId);
    // 柏宝箱列表上显示的供电状态最准（刚切过、还没存的时候也对）
    for (const grp of groups) {
      const li = doc.querySelector(`li.bai-bai-preset-group[data-preset-group-id="${cssId(grp.id)}"]`);
      if (li) grp.powered = !li.classList.contains('bai-bai-preset-group-powered-off');
    }
    return { groups, of };
  }
  // 分组供电：点柏宝箱自己的开关，让它自己记、自己存
  const powerBtn = (id) => doc.querySelector(`li.bai-bai-preset-group[data-preset-group-id="${cssId(id)}"] .bai-bai-preset-group-enable-toggle`);
  // TT 要等预设面板露过脸才画条目列表，柏宝箱的开关就长在那上面。没画过就让面板悄悄露一下：看不见、也点不着
  async function wakeList(ready) {
    const panel = doc.getElementById('completion_prompt_manager')?.closest('.drawer-content');
    if (!panel) return () => {};
    const was = panel.getAttribute('style');
    for (const [k, v] of Object.entries({ display: 'block', visibility: 'hidden', opacity: '0', 'pointer-events': 'none', position: 'fixed', inset: '0', width: '100vw', height: '100dvh', transform: 'none', transition: 'none', animation: 'none', 'z-index': '-1' })) panel.style.setProperty(k, v, 'important');
    const pm = await promptManager();
    for (let i = 0; i < 60 && !ready(); i++) {
      if (i === 2 || i === 14) await pm?.render?.(false);
      await sleep(70);
    }
    return () => {
      if (was === null) panel.removeAttribute('style');
      else panel.setAttribute('style', was);
    };
  }
  async function toggleGroupPower(id) {
    let hide = () => {};
    if (!powerBtn(id)) hide = await wakeList(() => powerBtn(id));
    try {
      const b = powerBtn(id);
      if (!b) {
        const plain = doc.querySelector('#completion_prompt_manager li.completion_prompt_manager_prompt') && !doc.querySelector('li.bai-bai-preset-group');
        throw new Error(plain ? '柏宝箱的「预设分组」没有开着，分组开关用不了' : '酒馆的预设列表还没画出来，先去「···」→ 预设 看一眼，再回来拨');
      }
      b.click();
      await sleep(200);
    } finally {
      hide();
    }
  }

  async function applyEntries(map) {
    const pm = await promptManager();
    if (!pm) throw new Error('读不到酒馆的预设条目');
    for (const [id, on] of map) {
      const e = pm.getPromptOrderEntry?.(pm.activeCharacter, id);
      if (e) e.enabled = on;
    }
    try {
      const counts = pm.tokenHandler?.getCounts?.();
      if (counts) for (const [id] of map) counts[id] = null;
    } catch (e) { /* 只影响 token 统计 */ }
    await pm.saveServiceSettings?.();
    pm.render?.();
  }

  // ---------- 方案：按预设存一套条目开关（和分组供电） ----------
  function store() {
    const c = ctx();
    const s = c.extensionSettings?.[STORE_KEY] && typeof c.extensionSettings[STORE_KEY] === 'object' ? c.extensionSettings[STORE_KEY] : {};
    s.presetSchemes = s.presetSchemes && typeof s.presetSchemes === 'object' ? s.presetSchemes : {};
    return s;
  }
  function saveStore(s) {
    const c = ctx();
    if (!c.extensionSettings) return;
    c.extensionSettings[STORE_KEY] = s;
    c.saveSettingsDebounced?.();
  }

  // ---------- 条目详情 ----------
  const ROLE_OPTIONS = [['system', '⚙ 系统'], ['user', '👤 用户'], ['assistant', '🤖 AI']];
  const POS_OPTIONS = [['0', '相对位置'], ['1', '聊天中 @深度']];
  const TRIGGER_NAMES = { normal: '普通', continue: '继续', impersonate: '代入', swipe: '滑动', regenerate: '重新生成', quiet: '后台' };
  function showPromptDetail(dpage, pm, pr, ent, back, onSaved) {
    let dirty = 0;
    wbHeader(dpage, '条目详情', async () => {
      if (dirty && !(await askConfirm('有修改还没保存', ['直接返回的话，改的内容就不要了。']))) return;
      back();
    });
    const form = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '10px', padding: '2px' } });
    dpage.append(form);
    const field = (label, control, hint) => el('label', { style: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' } }, [
      el('span', { textContent: label, style: { fontSize: '0.82em', opacity: '0.75' } }),
      control,
      hint ? el('span', { textContent: hint, style: { fontSize: '0.75em', opacity: '0.55' } }) : null,
    ]);
    const input = (v, extra = {}) => el('input', { className: 'text_pole', value: v, ...extra, style: { margin: '0', width: '100%', boxSizing: 'border-box', minWidth: '0' } });
    const select = (opts, v) => {
      const sl = el('select', { className: 'text_pole', style: { margin: '0', width: '100%', minWidth: '0' } });
      for (const [val, t] of opts.some(([x]) => x === v) ? opts : [...opts, [v, v]]) sl.append(el('option', { value: val, textContent: t }));
      sl.value = v;
      return sl;
    };
    const tags = [];
    if (pr.marker) tags.push('占位条目');
    if (pr.system_prompt) tags.push('酒馆自带');
    if (ent) tags.push(ent.enabled ? '开着' : '关着');
    form.append(el('div', { style: { fontSize: '0.8em', opacity: '0.65', wordBreak: 'break-all' } }, [
      `标识：${pr.identifier}` + (tags.length ? ' · ' + tags.join(' · ') : ''),
    ]));
    const trig = Array.isArray(pr.injection_trigger) ? pr.injection_trigger.filter(Boolean) : [];
    if (pr.marker) {
      form.append(
        field('名称', input(String(pr.name || pr.identifier), { disabled: true })),
        muted('这是占位条目：它本身没有内容，只是告诉酒馆把「' + String(pr.name || pr.identifier) + '」放在预设的这个位置。内容由酒馆自动填进去（比如聊天记录、角色描述、世界书）。', { lineHeight: '1.6' }),
      );
      return;
    }
    const orig = {
      name: String(pr.name ?? ''),
      role: String(pr.role || 'system'),
      pos: String(Number(pr.injection_position) === 1 ? 1 : 0),
      depth: String(pr.injection_depth ?? 4),
      order: String(pr.injection_order ?? 100),
      content: String(pr.content ?? ''),
    };
    const c = {
      name: input(orig.name),
      role: select(ROLE_OPTIONS, orig.role),
      pos: select(POS_OPTIONS, orig.pos),
      depth: input(orig.depth, { inputMode: 'numeric' }),
      order: input(orig.order, { inputMode: 'numeric' }),
      content: el('textarea', { className: 'text_pole', rows: 11, style: { margin: '0', width: '100%', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.5', fontFamily: 'inherit' } }),
    };
    c.content.value = orig.content;
    const count = el('span', { style: { fontSize: '0.75em', opacity: '0.55' } });
    const grid = (kids) => el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', alignItems: 'start' } }, kids);
    form.append(...[
      field('名称', c.name),
      grid([field('角色', c.role), field('位置', c.pos, '相对：按预设里的顺序放')]),
      grid([field('深度', c.depth, '0 = 最新一条消息之后'), field('顺序', c.order, '同一深度里，数字小的在前')]),
      contentField('内容', c.content, count, orig.name || '内容'),
      trig.length ? muted('只在这些时候发送：' + trig.map((t) => TRIGGER_NAMES[t] || t).join('、') + '（在酒馆的条目编辑里改）', { fontSize: '0.8em' }) : null,
      muted('这里改的是正在用的这一份；要写进预设文件，回列表点右上角「保存」。', { fontSize: '0.8em' }),
    ].filter(Boolean));
    const saveBtn = btn('保存', save, { fontWeight: 'bold' });
    dpage.append(el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end', flexShrink: '0' } }, [btn('还原', fill), saveBtn]));
    const cur = () => ({ name: c.name.value, role: c.role.value, pos: c.pos.value, depth: c.depth.value.trim(), order: c.order.value.trim(), content: c.content.value });
    function refresh() {
      const now = cur();
      dirty = Object.keys(orig).filter((k) => now[k] !== orig[k]).length;
      saveBtn.textContent = dirty ? `保存（${dirty}）` : '保存';
      const inChat = c.pos.value === '1';
      for (const k of ['depth', 'order']) {
        c[k].disabled = !inChat;
        c[k].style.opacity = inChat ? '1' : '0.45';
      }
      count.textContent = `${c.content.value.length} 字`;
    }
    function fill() {
      c.name.value = orig.name;
      c.role.value = orig.role;
      c.pos.value = orig.pos;
      c.depth.value = orig.depth;
      c.order.value = orig.order;
      c.content.value = orig.content;
      refresh();
    }
    for (const k of Object.keys(c)) {
      c[k].addEventListener('input', refresh);
      c[k].addEventListener('change', refresh);
    }
    async function save() {
      if (!dirty) return toast('info', '没有改动');
      const now = cur();
      const num = (v, label) => {
        if (!/^-?\d+$/.test(v)) throw new Error(`「${label}」要填整数`);
        return Number(v);
      };
      try {
        const depth = num(now.depth, '深度');
        const order = num(now.order, '顺序');
        if (depth < 0) throw new Error('「深度」不能小于 0');
        pr.name = now.name.trim() || pr.identifier;
        pr.role = now.role;
        pr.injection_position = Number(now.pos);
        pr.injection_depth = depth;
        pr.injection_order = order;
        pr.content = now.content;
        try {
          const counts = pm.tokenHandler?.getCounts?.();
          if (counts) counts[pr.identifier] = null;
        } catch (e) { /* 只影响 token 统计 */ }
        await pm.saveServiceSettings?.();
        pm.render?.();
        Object.assign(orig, { ...now, name: pr.name, depth: String(depth), order: String(order) });
        onSaved?.();
        fill();
        toast('success', '条目存好啦');
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }
    refresh();
  }

  // ==========================================================
  const ui = { query: '', open: new Set() };

  async function mount(pane) {
    ui.query = '';
    await showPage(pane);
  }

  async function showPage(pane) {
    pane.innerHTML = '';
    // 列表页放在 page 里，条目详情盖在上面；返回时勾选、展开、滚动都还在
    const page = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    pane.append(page);
    const saveBtn = btn('保存', async () => {
      if (pending().size || pendingPower().size) return toast('warning', '还有没应用的改动，先点「应用」');
      try {
        // 和酒馆预设页的「保存」走同一条路
        const native = doc.querySelector('#update_oai_preset');
        if (native) native.click();
        else await mgr()?.updatePreset?.();
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }, { padding: '4px 10px' });
    saveBtn.title = '把现在的开关写进预设文件（和酒馆预设页的「保存」一样）';
    wbHeader(page, '预设', null, saveBtn);
    if (!isChatCompletion()) {
      page.append(muted('预设页管的是「聊天补全（Chat Completion）」的预设；现在用的 API 不是这一类，所以先空着。', { padding: '8px 2px' }));
      return;
    }
    const pmgr = mgr();
    const pm = await promptManager();
    if (!pmgr || !pm) {
      const why = !pmgr ? '这个酒馆版本没有预设管理接口，请更新酒馆。' : '找不到酒馆的预设条目（提示词管理器）。先点开酒馆顶栏第一个图标（预设设置）看一眼，再回来点一下这个页签。';
      page.append(muted('读不到酒馆的预设：' + why, { padding: '8px 2px' }));
      return;
    }

    const presetName = pmgr.getSelectedPresetName?.() || oai()?.preset_settings_openai || '';
    let entries = (await readEntries()) || [];
    let grouping = readGroups();
    let desired = new Map(entries.map((e) => [e.id, e.enabled]));
    let desiredPower = new Map((grouping?.groups || []).map((g) => [g.id, g.powered]));
    pending = () => {
      const m = new Map();
      for (const e of entries) if (!e.locked && desired.get(e.id) !== e.enabled) m.set(e.id, desired.get(e.id));
      return m;
    };
    pendingPower = () => {
      const m = new Map();
      for (const g of grouping?.groups || []) if (desiredPower.get(g.id) !== g.powered) m.set(g.id, desiredPower.get(g.id));
      return m;
    };

    // 选预设 + 删除
    const sel = el('select', { className: 'text_pole', style: { flex: '1', minWidth: '0', margin: '0' } });
    for (const n of pmgr.getAllPresets?.() || []) sel.append(el('option', { value: n, textContent: n }));
    sel.value = presetName;
    sel.addEventListener('change', async () => {
      if ((pending().size || pendingPower().size) && !(await askConfirm('切换预设', ['这一页还有没应用的改动，换预设会丢掉，确定吗？']))) {
        sel.value = presetName;
        return;
      }
      try {
        await pmgr.selectPreset(pmgr.findPreset(sel.value));
        toast('success', '已切换预设：' + sel.value);
      } catch (e) {
        toast('error', '切换失败：' + errText(e));
      }
      await sleep(150);
      showPage(pane);
    });
    const delPreset = async () => {
      const name = sel.value;
      const others = (pmgr.getAllPresets?.() || []).filter((n) => n !== name);
      if (!others.length) return toast('warning', '只剩这一个预设了，留着吧');
      const tied = Bind.usersOf(name);
      const ok = await askConfirm(`删除预设：${name}`, [`这个预设文件会从酒馆里删掉，删完换到「${escHtml(others[0])}」。`, tied ? `有 ${tied} 张卡绑着它，删了以后要给它们改绑。` : '', '<b>删了就找不回来了。</b>']);
      if (!ok) return;
      try {
        // 先换到别的预设再删：酒馆删「正在用的」预设时界面和设置会对不上
        if (pmgr.getSelectedPresetName?.() === name) {
          await pmgr.selectPreset(pmgr.findPreset(others[0]));
          await sleep(400);
        }
        const done = await pmgr.deletePreset(name);
        if (done === false) throw new Error('酒馆没有删掉');
        try {
          await ctx().eventSource?.emit?.(ctx().eventTypes?.PRESET_DELETED || 'preset_deleted', { apiId: 'openai', name });
        } catch (e) { /* 别的扩展的事 */ }
        const s = store();
        delete s.presetSchemes[name];
        saveStore(s);
        ctx().saveSettingsDebounced?.();
        toast('success', '已删除预设：' + name);
      } catch (e) {
        toast('error', '删除失败：' + errText(e));
      }
      await sleep(300);
      showPage(pane);
    };

    // 搜索 + 方案
    const search = el('input', { className: 'text_pole', type: 'search', placeholder: '找一条', value: ui.query });
    search.addEventListener('input', () => {
      ui.query = search.value.trim();
      render();
    });
    const schemeSel = el('select', { className: 'text_pole', style: { flex: '1', minWidth: '0', margin: '0' } });
    const refreshSchemes = () => {
      schemeSel.innerHTML = '';
      schemeSel.append(el('option', { value: '', textContent: Object.keys(store().presetSchemes[presetName] || {}).length ? '选一个方案' : '还没存过方案' }));
      for (const n of Object.keys(store().presetSchemes[presetName] || {})) schemeSel.append(el('option', { value: n, textContent: n }));
      paintCells();
    };
    schemeSel.addEventListener('change', () => {
      const sc = (store().presetSchemes[presetName] || {})[schemeSel.value];
      if (!sc) return;
      for (const e of entries) if (!e.locked && e.id in (sc.entries || {})) desired.set(e.id, !!sc.entries[e.id]);
      for (const g of grouping?.groups || []) if (g.id in (sc.groups || {})) desiredPower.set(g.id, !!sc.groups[g.id]);
      paintCells();
      render();
      toast('info', `已载入方案「${schemeSel.value}」，点「应用」生效`);
    });
    const saveScheme = async () => {
      const name = ((await askInput('给这个方案起个名字：', '')) || '').trim();
      if (!name) return;
      const s = store();
      s.presetSchemes[presetName] = s.presetSchemes[presetName] || {};
      const sc = { entries: {}, groups: {} };
      for (const e of entries) if (!e.locked) sc.entries[e.id] = !!desired.get(e.id);
      for (const g of grouping?.groups || []) sc.groups[g.id] = !!desiredPower.get(g.id);
      s.presetSchemes[presetName][name] = sc;
      saveStore(s);
      refreshSchemes();
      schemeSel.value = name;
      paintCells();
      toast('success', `方案「${name}」已保存`);
    };
    const delScheme = async () => {
      const name = schemeSel.value;
      if (!name) return toast('warning', '先选一个方案，再删它');
      if (!(await askConfirm(`删除方案：${name}`, ['只删这个开关方案，预设本身不受影响。']))) return;
      const s = store();
      delete (s.presetSchemes[presetName] || {})[name];
      saveStore(s);
      refreshSchemes();
    };
    // 上面两格：预设、开关方案。点一下弹出手机自己的选择框
    const cells = el('div', { className: 'xfw-quad' });
    const cellOf = (icon, label, select) => {
      const c = quadCell(icon, label, '', '');
      c.append(select);
      return c;
    };
    const presetCell = cellOf('slide', '预设', sel);
    const schemeCell = cellOf('box', '开关方案', schemeSel);
    cells.append(presetCell, schemeCell);
    function paintCells() {
      const set = (c, v, none) => {
        const x = c.querySelector('.xfw-cellv');
        x.textContent = v || none;
        x.classList.toggle('none', !v);
      };
      set(presetCell, presetName, '没有选预设');
      set(schemeCell, schemeSel.value, schemeSel.options[0]?.textContent || '');
    }
    let moreOn = false;
    const moreBox = el('div', { style: { display: 'none', gap: '18px', flexWrap: 'wrap', padding: '2px 2px 4px', flexShrink: '0' } }, [
      linkText('存成方案', saveScheme),
      linkText('删掉这个方案', delScheme),
      Object.assign(linkText('删掉这个预设', delPreset), { style: 'font-size:0.8em;color:#d6282f;cursor:pointer;white-space:nowrap' }),
    ]);
    for (const x of moreBox.children) x.style.fontSize = '0.88em';
    const moreBtn = icoBtn('dots', '方案和删除', () => {
      moreOn = !moreOn;
      moreBox.style.display = moreOn ? 'flex' : 'none';
      moreBtn.classList.toggle('on', moreOn);
    });
    const bindBar = Bind.bar(() => showPage(pane));
    page.append(cells, bindBar.node, toolBar(search, [moreBtn]), moreBox);
    refreshSchemes();

    const info = el('span');
    const infoRow = el('div', { className: 'xfw-sec', style: { padding: '2px 2px 0' } }, [info, el('i'), linkText('全开', () => setMany(visible(), true)), linkText('全关', () => setMany(visible(), false))]);
    for (const x of infoRow.children) if (x !== info && x.tagName === 'SPAN') Object.assign(x.style, { fontSize: '1em', padding: '2px 4px' });
    const list = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '120px' } });
    page.append(infoRow, list);
    const applyBtn = el('div', { className: 'xfw-main', textContent: '应用', onclick: async () => {
      const m = pending();
      const pw = pendingPower();
      if (!m.size && !pw.size) return toast('info', '没有改动');
      try {
        if (m.size) await applyEntries(m);
        for (const [gid] of pw) await toggleGroupPower(gid);
        toast('success', `改好 ${m.size + pw.size} 处啦；想一直这样，记得点右上角「保存」`);
      } catch (e) {
        toast('error', '应用失败：' + errText(e));
      }
      await sleep(250);
      entries = (await readEntries()) || [];
      grouping = readGroups();
      desired = new Map(entries.map((e) => [e.id, e.enabled]));
      desiredPower = new Map((grouping?.groups || []).map((g) => [g.id, g.powered]));
      render();
      bindBar.paint();
    } });
    const visible = () => entries.filter((e) => !ui.query || e.name.toLowerCase().includes(ui.query.toLowerCase()));
    const setMany = (items, on) => {
      for (const e of items) if (!e.locked) desired.set(e.id, on);
      render();
    };
    // 有改动才出现的底栏：还原 / 应用
    const foot = el('div', { className: 'xfw-foot', style: { display: 'none' } }, [
      el('div', { className: 'xfw-side', textContent: '还原', style: { padding: '0 22px' }, onclick: () => {
        desired = new Map(entries.map((e) => [e.id, e.enabled]));
        desiredPower = new Map((grouping?.groups || []).map((g) => [g.id, g.powered]));
        render();
      } }),
      applyBtn,
    ]);
    page.append(foot);

    function checkbox(state, disabled) {
      const box = el('input', { type: 'checkbox', style: { width: '18px', height: '18px', margin: '0', flexShrink: '0' } });
      box.checked = state === true;
      box.indeterminate = state === 'mixed';
      box.disabled = !!disabled;
      return box;
    }
    const stateOf = (items) => {
      const can = items.filter((e) => !e.locked);
      const on = can.filter((e) => desired.get(e.id)).length;
      return !can.length ? false : on === 0 ? false : on === can.length ? true : 'mixed';
    };
    function entryRow(e, indent) {
      const box = checkbox(!!desired.get(e.id), e.locked);
      box.classList.add('xfw-switch');
      box.addEventListener('change', () => {
        Feel.tick();
        desired.set(e.id, box.checked);
        render();
      });
      const changed = !e.locked && desired.get(e.id) !== e.enabled;
      const open = () => openDetail(e.id);
      return el('div', {
        className: 'xfw-entryrow xfw-presetrow',
        style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.92em',
          padding: '9px 0 9px ' + (indent ? '30px' : '0'), borderTop: '1px solid var(--SmartThemeBorderColor, #444)', opacity: e.locked ? '0.55' : '1' },
      }, [
        el('label', { className: 'xfw-entrytick', style: { cursor: e.locked ? 'default' : 'pointer' } }, [box]),
        el('span', { textContent: e.name, onclick: open, style: { flex: '1', minWidth: '0', wordBreak: 'break-word', cursor: 'pointer' } }),
        e.marker ? el('span', { textContent: '占位', title: '酒馆的占位条目（比如聊天记录、角色描述放在哪）', style: { fontSize: '0.75em', opacity: '0.6', flexShrink: '0' } }) : null,
        changed ? el('span', { textContent: '•', title: '有没应用的改动', style: { color: 'var(--SmartThemeQuoteColor, orange)', flexShrink: '0' } }) : null,
        el('span', { textContent: '›', onclick: open, style: { opacity: '0.5', padding: '0 4px', cursor: 'pointer', flexShrink: '0', fontSize: '1.15em' } }),
      ]);
    }

    // 条目详情：看 / 改内容、角色、位置
    async function openDetail(id) {
      const pm = await promptManager();
      const pr = pm?.getPromptById?.(id);
      if (!pr) return toast('warning', '找不到这个条目，可能已经被删掉了');
      const ent = entries.find((x) => x.id === id);
      const keepScroll = list.scrollTop;
      page.style.display = 'none';
      const dpage = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
      pane.append(dpage);
      const back = () => {
        dpage.remove();
        page.style.display = 'flex';
        render();
        list.scrollTop = keepScroll;
      };
      showPromptDetail(dpage, pm, pr, ent, back, () => {
        if (ent) ent.name = String(pr.name || id);
      });
    }
    function render() {
      const scroll = list.scrollTop;
      list.innerHTML = '';
      const q = ui.query.toLowerCase();
      const match = (e) => !q || e.name.toLowerCase().includes(q);
      const on = entries.filter((e) => desired.get(e.id)).length;
      info.textContent = `开着 ${on} / ${entries.length} 条`;
      const sections = [];
      if (grouping) {
        for (const g of grouping.groups) sections.push({ g, items: entries.filter((e) => grouping.of[e.id] === g.id) });
        const loose = entries.filter((e) => !grouping.of[e.id] || !grouping.groups.some((g) => g.id === grouping.of[e.id]));
        if (loose.length) sections.push({ g: { id: '__loose', name: '未分组', loose: true }, items: loose });
      } else {
        sections.push({ g: null, items: entries });
      }
      for (const { g, items } of sections) {
        const vis = items.filter(match);
        if (q && !vis.length) continue;
        if (g) {
          const open = ui.open.has(g.id) || !!q;
          const st = stateOf(items);
          const box = checkbox(st, !items.some((e) => !e.locked));
          box.addEventListener('change', () => setMany(items, box.checked));
          const toggleOpen = () => {
            if (ui.open.has(g.id)) ui.open.delete(g.id);
            else ui.open.add(g.id);
            render();
          };
          const powered = g.loose ? true : desiredPower.get(g.id);
          const powerChanged = !g.loose && desiredPower.get(g.id) !== g.powered;
          list.append(el('div', {
            style: { display: 'flex', alignItems: 'center', gap: '10px', minHeight: '50px', borderTop: '1px solid var(--SmartThemeBorderColor, #444)',
              opacity: powered ? '1' : '0.5' },
          }, [
            box,
            el('span', { textContent: g.name, onclick: toggleOpen, style: { flex: '1', minWidth: '0', cursor: 'pointer', wordBreak: 'break-word', fontWeight: '600', padding: '12px 0' } }),
            g.loose ? null : Object.assign(linkText(`${powered ? '供电' : '断电'}${powerChanged ? ' •' : ''}`, () => {
              desiredPower.set(g.id, !desiredPower.get(g.id));
              render();
            }), { title: '柏宝箱的分组供电：断电时这一组的条目都不发，不管单个开没开', className: 'xfw-power' }),
            el('span', { className: 'xfw-liner', textContent: `${items.filter((e) => desired.get(e.id)).length}/${items.length}`, onclick: toggleOpen }),
            (() => { const a = ico('down'); a.addEventListener('click', toggleOpen); Object.assign(a.style, { width: '1em', height: '1em', opacity: '0.45', cursor: 'pointer', transform: open ? 'rotate(180deg)' : '' }); return a; })(),
          ]));
          if (!open) continue;
        }
        for (const e of vis) list.append(entryRow(e, !!g));
      }
      if (!list.childElementCount) list.append(asEmpty(el('div', { textContent: q ? '没有匹配的条目' : '这个预设里没有条目', style: { opacity: '0.7', padding: '8px 2px' } })));
      const n = pending().size + pendingPower().size;
      applyBtn.textContent = `应用 ${n} 处改动`;
      foot.style.display = n ? '' : 'none';
      list.scrollTop = scroll;
    }
    render();
  }
  let pending = () => new Map();
  let pendingPower = () => new Map();

  // ---------- 条目快照：绑定预设用 ----------
  // 快照 = { preset, e: Map(条目 id → { n: 名字, on }), g: Map(柏宝箱分组 id → { n, on }) }
  const usable = () => isChatCompletion() && !!mgr();
  const nowName = () => String(mgr()?.getSelectedPresetName?.() || oai()?.preset_settings_openai || '');
  const allNames = () => (mgr()?.getAllPresets?.() || []).map(String);
  async function snapshot() {
    if (!usable()) return null;
    const entries = await readEntries();
    const preset = nowName();
    if (!entries || !entries.length || !preset) return null;
    return {
      preset,
      e: new Map(entries.filter((x) => !x.locked).map((x) => [x.id, { n: x.name, on: x.enabled }])),
      g: new Map((readGroups()?.groups || []).map((x) => [x.id, { n: x.name, on: x.powered }])),
    };
  }
  // 快照里这一条该开还是关：先按 id 找，找不到（预设更新过，id 换了）再按名字找；名字重复的不猜
  function wantOf(map, id, name) {
    const hit = map.get(id);
    if (hit) return hit.on;
    const same = [...map.values()].filter((x) => x.n && x.n === name);
    return same.length === 1 ? same[0].on : undefined;
  }
  // 现在和快照差在哪：预设不一样，或者有几处开关不一样
  async function diff(snap) {
    if (!usable()) return null;
    if (nowName() !== snap.preset) return { preset: true, n: 0 };
    const entries = (await readEntries()) || [];
    let n = 0;
    for (const e of entries) {
      const w = e.locked ? undefined : wantOf(snap.e, e.id, e.name);
      if (w !== undefined && w !== e.enabled) n++;
    }
    for (const g of readGroups()?.groups || []) {
      const w = wantOf(snap.g, g.id, g.name);
      if (w !== undefined && w !== g.powered) n++;
    }
    return { preset: false, n };
  }
  // 正在用的预设里，有没有改了内容却没点保存的条目（换预设会丢）
  let okToLose = '';
  function unsavedEdits() {
    try {
      const file = mgr().getCompletionPresetByName?.(nowName());
      if (!Array.isArray(file?.prompts) || !Array.isArray(oai()?.prompts)) return [];
      const was = new Map(file.prompts.filter((p) => p && typeof p.content === 'string').map((p) => [p.identifier, p.content]));
      return oai().prompts.filter((p) => p && typeof p.content === 'string' && was.has(p.identifier) && was.get(p.identifier) !== p.content);
    } catch (e) {
      return [];
    }
  }
  // 换预设，并且等酒馆真的换完（它换完会发一个事件；没等到就看名字）
  async function switchPreset(name) {
    const es = ctx().eventSource;
    const type = ctx().eventTypes?.OAI_PRESET_CHANGED_AFTER || ctx().event_types?.OAI_PRESET_CHANGED_AFTER || 'oai_preset_changed_after';
    let done = false;
    const heard = () => { done = true; };
    try {
      es?.on?.(type, heard);
    } catch (e) { /* 听不到就靠等 */ }
    try {
      await mgr().selectPreset(mgr().findPreset(name));
      for (let i = 0; i < 40 && !done; i++) {
        await sleep(50);
        if (i > 12 && nowName() === name) break;
      }
      await sleep(120);
    } finally {
      try {
        (es?.removeListener || es?.off)?.call(es, type, heard);
      } catch (e) { /* 忽略 */ }
    }
    if (nowName() !== name) throw new Error(`酒馆没换到「${name}」`);
  }
  // 照快照换回去。返回 { missing } 找不到预设 / { kept } 用户不想丢没保存的内容 / { switched, n } 换了什么
  async function applySnap(snap) {
    if (!usable()) return { skip: true };
    if (!allNames().includes(snap.preset)) return { missing: true };
    let switched = false;
    if (nowName() !== snap.preset) {
      const lost = unsavedEdits();
      const mark = nowName() + lost.map((p) => p.identifier + p.content.length).join();
      if (lost.length && okToLose !== mark) {
        const ok = await askConfirm(`要换到预设「${snap.preset}」吗？`, [
          `「${escHtml(nowName())}」里有 ${lost.length} 条改了内容还没保存：${lost.slice(0, 3).map((p) => `「${escHtml(p.name || p.identifier)}」`).join('、')}。`,
          '<b>现在换过去，没保存的内容会丢。</b>想留着就点取消，去预设里保存一下。',
        ]);
        if (!ok) return { kept: true };
        okToLose = mark;
      }
      await switchPreset(snap.preset);
      switched = true;
    }
    const m = new Map();
    for (const e of (await readEntries()) || []) {
      const w = e.locked ? undefined : wantOf(snap.e, e.id, e.name);
      if (w !== undefined && w !== e.enabled) m.set(e.id, w);
    }
    if (m.size) await applyEntries(m);
    let n = m.size;
    let power = '';
    if (switched && readGroups()) await sleep(350); // 柏宝箱换完预设要重画分组
    for (const g of readGroups()?.groups || []) {
      const w = wantOf(snap.g, g.id, g.name);
      if (w === undefined || w === g.powered) continue;
      for (let i = 0; i < 10 && !doc.querySelector(`li.bai-bai-preset-group[data-preset-group-id="${cssId(g.id)}"]`); i++) await sleep(200);
      try {
        await toggleGroupPower(g.id);
        n++;
      } catch (e) {
        power = errText(e);
      }
    }
    return { switched, n, power };
  }
  // 存过的开关方案：{ 预设, 名字, 快照 }，绑定时可以直接拿来用
  function schemes() {
    const out = [];
    for (const [preset, all] of Object.entries(store().presetSchemes)) {
      if (!allNames().includes(preset)) continue;
      for (const [name, sc] of Object.entries(all || {})) {
        const map = (o) => new Map(Object.entries(o || {}).map(([k, v]) => [k, { n: '', on: !!v }]));
        out.push({ preset, name, snap: { preset, e: map(sc.entries), g: map(sc.groups) } });
      }
    }
    return out;
  }

  // 聊天里点小兔 → 预设：条目直接开关（当场生效），点名字看内容；改完想留着要存进预设
  let peekAt = { preset: '', seen: new Set(), folds: new Set(), q: '' };
  function entryPeek(go) {
    const name = nowName();
    if (peekAt.preset !== name) peekAt = { preset: name, seen: new Set(), folds: new Set(), q: '', dirty: false };
    const at = peekAt;
    const count = el('span');
    const keep = el('u', { textContent: '存进预设', onclick: () => {
      try {
        const native = doc.querySelector('#update_oai_preset');
        if (native) native.click();
        else mgr()?.updatePreset?.();
        at.dirty = false;
        paintInfo();
      } catch (e) {
        toast('error', '没存成：' + errText(e));
      }
    } });
    const whole = el('u', { textContent: '整页 ›', onclick: () => go.whole() });
    for (const x of [keep, whole]) x.setAttribute('role', 'button');
    const info = el('div', { className: 'xfw-peekinfo' }, [count, el('i', { style: { flex: '1' } }), keep, whole]);
    const list = el('div', { className: 'xfw-peeklist' }, [bunSay('小兔在翻…', { opacity: '0.6', padding: '8px 0' })]);
    const wrap = el('div', {}, [info, list]);
    let entries = [];
    let grouping = null;
    const paintInfo = () => {
      count.textContent = entries.length ? `开着 ${entries.filter((e) => e.enabled).length} / ${entries.length} 条` : '';
      keep.style.display = at.dirty ? '' : 'none';
    };
    // 连着拨好几个：攒一小会儿一起写
    let todo = new Map();
    let timer = 0;
    let line = Promise.resolve();
    const flush = () => {
      clearTimeout(timer);
      const m = todo;
      todo = new Map();
      if (m.size) {
        line = line.then(() => applyEntries(m)).catch((e) => {
          toast('error', '没改成：' + errText(e));
          return load();
        });
      }
      return line;
    };
    const turn = (e, v) => {
      e.enabled = v;
      at.dirty = true;
      todo.set(e.id, v);
      clearTimeout(timer);
      timer = setTimeout(flush, 260);
      paintInfo();
      paintGroups();
    };
    const heads = new Map();
    const paintGroups = () => { for (const [items, small] of heads) small.textContent = `${items.filter((e) => e.enabled).length}/${items.length}`; };
    const row = (e, indent) => Books.entryRow({
      uid: e.id, title: e.name, text: e.text, keys: [], constant: false, locked: e.locked, tag: e.marker ? '占位' : '',
      empty: e.marker ? '占位条目，自己没有内容：酒馆会把「' + e.name + '」填在这个位置。' : '',
    }, {
      on: e.enabled, indent, seen: at.seen, onSwitch: (v) => turn(e, v),
      onDetail: async () => {
        await flush();
        go.entry(e.id);
      },
    });
    const paint = () => {
      const w = at.q.trim().toLowerCase();
      heads.clear();
      const rows = [];
      const known = new Set((grouping?.groups || []).map((g) => g.id));
      const secs = grouping ? [...grouping.groups.map((g) => ({ g, items: entries.filter((e) => grouping.of[e.id] === g.id) })), { g: { id: '__loose', name: '未分组', loose: true, powered: true }, items: entries.filter((e) => !known.has(grouping.of[e.id])) }] : [{ g: null, items: entries }];
      for (const { g, items } of secs) {
        const vis = items.filter((e) => !w || e.name.toLowerCase().includes(w));
        if (!vis.length) continue;
        const open = !g || !!w || at.folds.has(g.id);
        if (g) {
          const small = el('small');
          heads.set(items, small);
          const flip = () => { if (at.folds.has(g.id)) at.folds.delete(g.id); else at.folds.add(g.id); Feel.grow(list, paint); };
          const power = g.loose ? null : el('input', { type: 'checkbox', className: 'xfw-switch', checked: g.powered, title: '柏宝箱的分组供电：断电时这一组都不发' });
          power?.addEventListener('change', async () => {
            Feel.tick();
            try {
              await toggleGroupPower(g.id);
              g.powered = power.checked;
              at.dirty = true;
              head.classList.toggle('off', !g.powered);
              paintInfo();
            } catch (e) {
              power.checked = !power.checked;
              toast('error', errText(e));
            }
          });
          const head = el('div', { className: 'xfw-peekgroup' + (open ? ' on' : '') + (g.powered ? '' : ' off') }, [
            power ? el('label', { className: 'xfw-entrytick' }, [power]) : null, el('span', { textContent: g.name, onclick: flip }), small, Object.assign(ico('down'), { onclick: flip }),
          ].filter(Boolean));
          rows.push(head);
        }
        if (open) rows.push(...vis.map((e) => row(e, !!g)));
      }
      list.replaceChildren(...(rows.length ? rows : [muted(w ? '没有这一条' : '这个预设里没有条目', { padding: '8px 0' })]));
      paintGroups();
    };
    async function load() {
      const pm = await promptManager();
      entries = ((await readEntries()) || []).map((e) => ({ ...e, text: String(pm?.getPromptById?.(e.id)?.content ?? '') }));
      grouping = readGroups();
      paintInfo();
      paint();
    }
    load().then(() => {
      if (entries.length > 12) {
        const q = el('input', { className: 'text_pole', type: 'search', placeholder: '找一条', value: at.q });
        q.addEventListener('input', () => { at.q = q.value; paint(); });
        info.after(q);
      }
      go.done?.();
    }).catch((e) => list.replaceChildren(muted('预设读不出来：' + errText(e), { padding: '8px 0' })));
    return wrap;
  }
  // 从别处直接进某一条的设置，返回就回到来的地方
  async function openEntry(pane, id, back) {
    const pm = await promptManager();
    const pr = pm?.getPromptById?.(id);
    if (!pr) {
      toast('warning', '找不到这个条目，可能已经被删掉了');
      return back();
    }
    pane.innerHTML = '';
    const dpage = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    pane.append(dpage);
    showPromptDetail(dpage, pm, pr, ((await readEntries()) || []).find((x) => x.id === id), back, () => {});
  }

  return { mount, usable, nowName, allNames, snapshot, diff, applySnap, schemes, entryPeek, openEntry };
});

// ==========================================================
//  页签：美化（切换酒馆「用户设置 → UI 主题」里的美化）
// ==========================================================
const Looks = safeModule('美化', () => {
  const STORE_KEY = 'xf_workbench'; // 最近换过的美化，存在酒馆的扩展设置里
  let cache = null; // { at, list }：酒馆里的美化（带颜色）

  const select = () => doc.getElementById('themes');
  const optionNames = () => [...(select()?.options || [])].map((o) => o.value).filter(Boolean);
  const currentName = () => ctx().powerUserSettings?.theme || select()?.value || '';

  // 美化的完整数据（颜色、自定义 CSS）在酒馆的设置接口里；读不到就只有名字
  async function loadLooks(force = false) {
    if (!force && cache && Date.now() - cache.at < 60000) return cache.list;
    let list = null;
    try {
      const res = await P.fetch(apiUrl('api/settings/get'), { method: 'POST', headers: stHeaders(), body: '{}', cache: 'no-cache' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.themes)) list = data.themes.filter((t) => t && t.name);
      }
    } catch (e) { /* 用下面的名字清单 */ }
    // 以酒馆下拉框里的为准：刚导入的也算
    const names = optionNames();
    if (names.length) {
      const byName = new Map((list || []).map((t) => [t.name, t]));
      list = names.map((n) => byName.get(n) || { name: n });
    }
    cache = { at: Date.now(), list: list || [] };
    return cache.list;
  }

  function loadStore() {
    const s = ctx().extensionSettings?.[STORE_KEY];
    return s && typeof s === 'object' ? s : {};
  }
  function remember(name) {
    const c = ctx();
    if (!c.extensionSettings) return;
    const s = loadStore();
    s.recentLooks = [name, ...(s.recentLooks || []).filter((n) => n !== name)].slice(0, 6);
    c.extensionSettings[STORE_KEY] = s;
    c.saveSettingsDebounced?.();
  }

  async function applyLook(name) {
    const sel = select();
    if (sel && [...sel.options].some((o) => o.value === name)) {
      // 和在「用户设置 → UI 主题」下拉框里选一样，酒馆自己会换颜色、换自定义 CSS、保存
      sel.value = name;
      const $ = P.jQuery || P.$;
      if ($) $(sel).trigger('change');
      else sel.dispatchEvent(new P.Event('change', { bubbles: true }));
    } else {
      const c = ctx();
      if (typeof c.executeSlashCommandsWithOptions !== 'function') throw new Error('找不到这个美化');
      await c.executeSlashCommandsWithOptions(`/theme ${name}`, {});
    }
    remember(name);
    await new Promise((r) => setTimeout(r, 150));
    resyncTheme(); // 面板是「★ 跟随酒馆美化」的话，跟着换色
  }

  // 导入：用酒馆自己的导入入口（同样会检查重名、@import）
  // 选好的美化文件：检查过再交给酒馆自己的导入，一次能好几个
  async function importLook(files, onDone) {
    const input = doc.getElementById('ui_preset_import_file');
    if (!input) return toast('warning', '找不到酒馆的美化导入入口，请在「用户设置 → UI 主题」里导入');
    let ok = 0;
    for (const f of files) {
      let t = null;
      try {
        t = JSON.parse(await f.text());
      } catch (e) { /* 不是 json */ }
      if (!t?.name || !['main_text_color', 'blur_tint_color', 'chat_tint_color', 'custom_css'].some((k) => k in t)) {
        toast('warning', `「${f.name}」看着不像美化文件，先跳过了`);
        continue;
      }
      if (optionNames().includes(t.name)) {
        toast('warning', `已经有一套叫「${t.name}」的了，要换新的先把旧的删掉`);
        continue;
      }
      handFile(input, f);
      // 等酒馆收好：下拉框里出现它的名字。CSS 里带 @import 的，酒馆会先弹窗问一句，多等一会儿
      const end = Date.now() + (String(t.custom_css || '').includes('@import') ? 90000 : 10000);
      while (!optionNames().includes(t.name) && Date.now() < end) await new Promise((r) => { setTimeout(r, 120); });
      if (optionNames().includes(t.name)) ok++;
      else toast('error', `「${t.name}」没导进来`);
    }
    if (!ok) return;
    cache = null;
    if (files.length > 1) toast('success', `导入好 ${ok} 套美化`);
    onDone();
  }

  // ---------- 色块：大概看出这套美化是什么颜色 ----------
  function rgbOf(color) {
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(String(color || ''));
    if (m) return [+m[1], +m[2], +m[3]];
    const h = /^#([0-9a-f]{3,8})$/i.exec(String(color || '').trim());
    if (!h) return null;
    let x = h[1];
    if (x.length <= 4) x = x.split('').map((ch) => ch + ch).join('');
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)];
  }
  const isLight = (color) => {
    const c = rgbOf(color);
    return c ? 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 150 : null;
  };
  function swatch(t, size = '44px') {
    const tint = t.blur_tint_color || t.chat_tint_color;
    const text = t.main_text_color;
    // 美化的底色常常是半透明的，垫一层和字色相反的底，色块看着才接近实际效果
    const back = isLight(text) === true ? '#1e1e1e' : isLight(text) === false ? '#f4f4f4' : 'var(--xfw-soft, #888)';
    return el('div', {
      style: {
        width: size, height: size, borderRadius: '10px', flexShrink: '0', position: 'relative', overflow: 'hidden', boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: tint ? `linear-gradient(${tint}, ${tint}), ${back}` : back,
        border: `2px solid ${t.border_color || 'var(--SmartThemeBorderColor, #555)'}`,
      },
    }, [
      el('span', { textContent: '文', style: { color: text || 'inherit', fontWeight: 'bold', fontSize: '1.05em', lineHeight: '1' } }),
      t.quote_text_color
        ? el('span', { style: { position: 'absolute', right: '4px', bottom: '4px', width: '9px', height: '9px', borderRadius: '50%', background: t.quote_text_color } })
        : null,
      t.italics_text_color
        ? el('span', { style: { position: 'absolute', left: '4px', bottom: '4px', width: '7px', height: '7px', borderRadius: '50%', background: t.italics_text_color } })
        : null,
    ]);
  }
  const hasCss = (t) => typeof t.custom_css === 'string' && t.custom_css.trim().length > 0;
  const tag = (text) =>
    el('span', {
      textContent: text,
      style: { fontSize: '0.7em', padding: '0 6px', borderRadius: '999px', whiteSpace: 'nowrap', flexShrink: '0',
        border: '1px solid var(--SmartThemeBorderColor, #666)', opacity: '0.75' },
    });
  const sectionTitle = (text) =>
    el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.7', padding: '10px 2px 4px', fontWeight: 'bold' } });

  // ==========================================================
  const ui = { query: '', scroll: 0, manage: false };

  async function mount(pane) {
    ui.query = '';
    ui.scroll = 0;
    ui.manage = false;
    await showHome(pane, true);
  }

  // 删酒馆美化：删的是正在用的，先换到别的再删
  async function deleteLook(name, list) {
    const ok = await askConfirm(`删除美化：${name}`, ['这套美化的文件会从酒馆里删掉。', '<b>删了就找不回来了</b>（导出过的文件不受影响）。']);
    if (!ok) return false;
    if (currentName() === name) {
      const other = list.find((t) => t.name !== name);
      if (other) await applyLook(other.name);
    }
    const res = await P.fetch(apiUrl('api/themes/delete'), { method: 'POST', headers: stHeaders(), body: JSON.stringify({ name }) });
    if (!res.ok) throw new Error('酒馆返回 ' + res.status);
    const sel = select();
    [...(sel?.options || [])].filter((o) => o.value === name).forEach((o) => o.remove());
    const st = loadStore();
    if (Array.isArray(st.recentLooks)) {
      st.recentLooks = st.recentLooks.filter((n) => n !== name);
      ctx().saveSettingsDebounced?.();
    }
    cache = null;
    return true;
  }

  async function showHome(pane, force = false) {
    pane.innerHTML = '';
    wbHeader(pane, '美化');
    const box = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column' } });
    const curBox = el('div', { style: { flexShrink: '0' } });
    const search = el('input', { className: 'text_pole', type: 'search', placeholder: '找一套美化', value: ui.query });
    const take = (files) => importLook(files, () => { if (pane.isConnected) showHome(pane, true); }).catch((e) => toast('error', '导入失败：' + errText(e)));
    if (Shell.on()) pane.append(bunSay('现在用的是小兔布局，酒馆美化先歇着，换了也看不出来。想用美化就去 设置 → 聊天布局 换回原版～', { padding: '2px 2px 4px', flexShrink: '0' }));
    pane.append(curBox, toolBar(search, [
      icoBtn('trash', ui.manage ? '不删了' : '删美化', () => { ui.manage = !ui.manage; showHome(pane); }, { on: ui.manage }),
      fileBtn('plus', '导入美化文件（.json）', '.json,application/json', take),
    ]), box);
    box.append(bunSay('小兔在找…', { padding: '6px 2px', opacity: '0.6' }));
    const list = await loadLooks(force);
    if (!pane.isConnected) return;
    const byName = new Map(list.map((t) => [t.name, t]));

    function paintCurrent() {
      curBox.innerHTML = '';
      const cur = byName.get(currentName()) || (currentName() ? { name: currentName() } : null);
      curBox.append(
        cur
          ? boxRow({
            face: swatch(cur, '48px'),
            title: cur.name,
            sub: '正在用的美化' + (hasCss(cur) ? ' · 带自定义 CSS' : ''),
            onClick: () => {},
          })
          : bunSay('还没选美化，用的是酒馆默认的样子', { padding: '4px 2px', opacity: '0.7' }),
      );
    }

    function lookRow(t) {
      const isCur = t.name === currentName();
      return el('div', {
        className: 'pm-row xfw-line',
        onclick: async () => {
          if (isCur || ui.manage) return;
          try {
            await applyLook(t.name);
            toast('success', `已换上：${t.name}`);
          } catch (e) {
            toast('error', '换美化失败：' + errText(e));
          }
          paintCurrent();
          render();
        },
        style: { padding: '9px 0' },
      }, [
        swatch(t),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { className: 'xfw-linev', textContent: t.name, style: { fontWeight: '600' } }),
          hasCss(t) ? el('div', { className: 'xfw-quiet', textContent: '带自定义 CSS', style: { marginTop: '3px' } }) : null,
        ]),
        ui.manage
          ? chip('删除', false, async () => {
            try {
              if (await deleteLook(t.name, list)) {
                toast('success', `已删除美化：${t.name}`);
                showHome(pane, true);
              }
            } catch (e) {
              toast('error', '删除失败：' + errText(e));
            }
          }, { color: '#d6282f', borderColor: '#d6282f', opacity: '1' })
          : isCur
            ? el('span', { className: 'xfw-state', textContent: '用着' })
            : el('span', { className: 'xfw-linego', textContent: '换上' }),
      ]);
    }

    function render() {
      box.innerHTML = '';
      const q = ui.query.trim().toLowerCase();
      const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
      if (q) {
        const hit = sorted.filter((t) => t.name.toLowerCase().includes(q));
        box.append(secHead('搜到', hit.length));
        hit.forEach((t) => box.append(lookRow(t)));
        if (!hit.length) box.append(asEmpty(bunSay('小兔没找到…换个词试试？', { padding: '6px 2px', opacity: '0.7' })));
        return;
      }
      const recent = (loadStore().recentLooks || []).filter((n) => byName.has(n) && n !== currentName()).slice(0, 4);
      if (recent.length && list.length > 5) {
        box.append(secHead('最近换过'));
        recent.forEach((n) => box.append(lookRow(byName.get(n))));
      }
      box.append(secHead('全部', list.length));
      sorted.forEach((t) => box.append(lookRow(t)));
      if (!list.length) box.append(asEmpty(bunSay('这里还空空的，点搜索旁边的 ＋ 放一套美化进来吧', { padding: '6px 2px', opacity: '0.7' })));
      box.append(muted(ui.manage ? '点「删除」会把那套美化从酒馆里删掉。' : '这里换的是酒馆的美化（「用户设置 → UI 主题」）。工作台自己的外观在右上角齿轮里。', { padding: '12px 2px 4px' }));
    }

    search.addEventListener('input', () => { ui.query = search.value; render(); });
    box.addEventListener('scroll', () => { ui.scroll = box.scrollTop; });
    paintCurrent();
    render();
    box.scrollTop = ui.scroll;
  }


  // ==========================================================
  //  「外观」设置页：工作台皮肤画廊（右上角设置按钮进来）
  // ==========================================================
  let settingsBack = null;
  function modePreview(m) {
    const prev = el('div', { className: 'xfw-skincard-img' });
    const skin = skinOf(m);
    const pal = skin ? Skins.palette(skin) : THEMES[m] || overlay?.__synced || {};
    const bg = pal['--SmartThemeBlurTintColor'] || '#888';
    const text = pal['--SmartThemeBodyColor'] || '#000';
    const accent = pal['--SmartThemeQuoteColor'] || '#d6282f';
    const line = pal['--SmartThemeBorderColor'] || '#999';
    // 没有封面图的：画一个迷你版的面板
    const mini = () => {
      prev.style.background = bg;
      prev.append(
        el('div', { className: 'xfw-skincard-line', style: { width: '45%', background: accent } }),
        el('div', { className: 'xfw-skincard-line', style: { width: '80%', background: text, opacity: '0.55' } }),
        el('div', { className: 'xfw-skincard-line', style: { width: '62%', background: line } }),
      );
    };
    if (skin) {
      Skins.imageUrl(skin.id, 'banner').then((url) => {
        if (url) prev.style.backgroundImage = `url("${url}")`;
        else mini();
      }).catch(mini);
    } else mini();
    return prev;
  }

  function settingsHome(pane, back) {
    if (back) settingsBack = back;
    pane.innerHTML = '';
    wbHeader(pane, '设置', () => (settingsBack ? settingsBack() : showTab('now')));
    const box = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '12px', padding: '2px 0 10px' } });
    pane.append(box);
    // 副 API：小兔分类、写简介、问小兔、剧情成就都用它
    const api = Ach.cfg().api || {};
    const apiOk = Judge.configured();
    box.append(el('div', { className: 'xfw-label', textContent: '小兔的副 API' }));
    box.append(boxRow({
      kind: 'api',
      face: el('span', { className: 'xfw-bun', style: { width: '28px', height: '28px', margin: '0 4px', verticalAlign: 'middle' } }),
      title: apiOk ? String(api.model || '').trim() + ((Ach.cfg().api2 || {}).same === false && Ach.cfg().api2?.model ? ` · 小兔用 ${String(Ach.cfg().api2.model).trim()}` : '') : '还没设置',
      sub: apiOk ? (api.test ? (api.test.ok ? '连接正常' : '上次测试没连上') : '还没测试过') + ((Ach.cfg().api2 || {}).same === false ? ' · 问小兔单独设了一个' : ' · 小兔分类、写简介、问小兔、剧情成就都用它') : '填好以后，小兔才能帮你分类、写简介、挑卡',
      onClick: () => Comp.apiSettings(pane, () => settingsHome(pane)),
    }));
    box.append(el('div', { className: 'xfw-label', textContent: '聊天布局' }));
    box.append(boxRow({
      kind: 'layout', face: Object.assign(ico('layout'), { style: 'width:22px;height:22px;margin:0 7px;opacity:.8' }), title: Shell.cfg().on ? '小兔布局' : '酒馆原版',
      sub: Shell.cfg().on ? '顶栏、楼层按钮、字号都能调' : '换成简约的顶栏、按钮放正文下面', go: '›', onClick: () => Shell.page(pane, () => settingsHome(pane)),
    }));
    const mode = loadTheme();
    box.append(el('div', { className: 'xfw-label', textContent: '工作台外观（点一张就换上）' }));
    box.append(el('div', { className: 'xfw-skingrid' }, allModes().map((m) => {
      const on = m === mode;
      return el('div', {
        className: 'xfw-skincard' + (on ? ' on' : ''),
        onclick: () => {
          if (on) return;
          setMode(m);
          settingsHome(pane);
        },
      }, [
        modePreview(m),
        el('div', { className: 'xfw-skincard-name', textContent: `${skinOf(m) ? '' : modeIcon(m) + ' '}${modeName(m)}` }),
        on ? el('span', { className: 'xfw-skincard-check', textContent: '✓' }) : null,
      ]);
    })));
    const cur = skinOf(mode);
    box.append(el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, [
      cur ? btn(cur.builtin ? `复制「${modeName(mode)}」来改` : `编辑「${modeName(mode)}」`, async (ev) => {
        if (!cur.builtin) return showSkinEditor(pane, cur.id);
        // 内置的不能直接改：复制一份（连图片）再打开编辑
        const b = ev.currentTarget;
        b.textContent = '复制中…';
        try {
          const c = await Skins.copyOf(cur);
          toast('success', `已复制：${c.name}，改这份就行`);
          showSkinEditor(pane, c.id);
        } catch (e) {
          toast('error', '复制失败：' + errText(e));
          settingsHome(pane);
        }
      }, { maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }) : null,
      btn('＋ 新建皮肤', () => showSkinEditor(pane, Skins.create({ name: '新皮肤' }).id)),
      coverFile(btn('导入皮肤', null), { accept: '.json,application/json', label: '导入皮肤', onFiles: async (f) => {
        try {
          const sk = await Skins.importSkin(f);
          setMode('skin:' + sk.id);
          toast('success', `已导入皮肤：${sk.name}`);
        } catch (e) {
          toast('error', '导入失败：' + errText(e));
        }
        settingsHome(pane);
      } }),
    ]));
    box.append(muted('内置的几套会跟着更新；自己做的皮肤只存在这台手机上。'));
    box.append(el('div', { className: 'xfw-label', textContent: '关于', style: { paddingTop: '6px' } }));
    box.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
      el('span', { textContent: `工作台 v${Upd.version || '?'}`, style: { flex: '1', fontSize: '0.9em' } }),
      btn('检查更新', () => onUpdateClick()),
    ]));
  }

  async function showSkinEditor(pane, id) {
    const skin = Skins.get(id);
    if (!skin) return settingsHome(pane);
    setMode('skin:' + id); // 一边改一边看
    pane.innerHTML = '';
    if (skin.builtin) {
      wbHeader(pane, '内置皮肤', () => settingsHome(pane));
      const copyBtn = btn('复制一份来改', async () => {
        copyBtn.textContent = '复制中…';
        try {
          const c = await Skins.copyOf(skin);
          toast('success', `已复制：${c.name}`);
          showSkinEditor(pane, c.id);
        } catch (e) {
          copyBtn.textContent = '复制一份来改';
          toast('error', '复制失败：' + errText(e));
        }
      }, { alignSelf: 'flex-start', fontWeight: 'bold' });
      pane.append(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '6px 2px' } }, [
        el('b', { textContent: skin.name }),
        skin.author ? muted('作者：' + skin.author) : null,
        muted('内置皮肤会跟着 🔄 一起更新，所以不能直接改。想调颜色、换图，就复制一份来改。'),
        copyBtn,
      ]));
      return;
    }
    wbHeader(pane, '编辑皮肤', () => settingsHome(pane));
    const box = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '14px', padding: '2px 0 10px' } });
    pane.append(box);
    const refresh = () => {
      Skins.save(skin);
      applyTheme(loadTheme());
      paintThemeButtons();
    };
    const field = (label, ...children) =>
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
        el('span', { textContent: label, style: { fontSize: '0.85em', opacity: '0.75', fontWeight: 'bold' } }),
        ...children,
      ]);
    const small = { padding: '4px 10px', fontSize: '0.85em', textAlign: 'center' };

    box.append(muted('改的时候面板会马上跟着变。图片只存在这台手机上，怕丢就用最下面的「导出皮肤文件」备份。'));

    // 名字
    const name = el('input', { className: 'text_pole', value: skin.name, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
    name.addEventListener('change', () => {
      const v = name.value.trim();
      if (!v) {
        name.value = skin.name;
        return;
      }
      skin.name = v;
      refresh();
    });
    box.append(field('名字', name));

    // 颜色
    skin.colors = skin.colors || {};
    box.append(field('颜色', el('div', { className: 'xfw-colors' }, Skins.COLORS.map(([k, label]) => {
      const inp = el('input', { type: 'color', value: Skins.toHex(skin.colors[k], '#ffffff') });
      inp.addEventListener('input', () => {
        skin.colors[k] = inp.value;
        refresh();
      });
      return el('label', {}, [inp, el('span', { textContent: label })]);
    }))));

    // 浓淡、圆角
    const range = (label, min, max, value, unit, onInput) => {
      const out = el('span', { textContent: value + unit, style: { width: '3.2em', textAlign: 'right', fontSize: '0.85em', flexShrink: '0' } });
      const r = el('input', { type: 'range', min: String(min), max: String(max), value: String(value), style: { flex: '1', minWidth: '0', accentColor: 'var(--SmartThemeQuoteColor)' } });
      r.addEventListener('input', () => {
        out.textContent = r.value + unit;
        onInput(Number(r.value));
      });
      return el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
        el('span', { textContent: label, style: { fontSize: '0.88em', width: '6.5em', flexShrink: '0' } }), r, out,
      ]);
    };
    box.append(field('细节',
      range('背景淡化', 0, 100, Math.round((skin.veil ?? 0.8) * 100), '%', (v) => {
        skin.veil = v / 100;
        refresh();
      }),
      range('圆角', 0, 24, Number(skin.radius ?? 14), 'px', (v) => {
        skin.radius = v;
        refresh();
      }),
    ));

    // 图片素材
    const slotRow = ([k, label, hint]) => {
      const thumb = el('div', { className: 'xfw-skinthumb', textContent: '空' });
      const paintThumb = async () => {
        let url = null;
        try {
          url = await Skins.imageUrl(skin.id, k);
        } catch (e) { /* 当没有 */ }
        thumb.classList.toggle('has', !!url);
        thumb.style.backgroundImage = url ? `url("${url}")` : '';
        thumb.textContent = url ? '' : '空';
        clear.style.display = url ? '' : 'none';
      };
      const upText = el('span', { textContent: '上传' });
      const up = coverFile(btn('', null, small), { accept: 'image/*', label: `上传${label}`, onFiles: async (f) => {
        upText.textContent = '处理中…';
        try {
          await Skins.setImage(skin, k, f);
          toast('success', `${label} 已换上`);
        } catch (e) {
          toast('error', '上传失败：' + errText(e));
        }
        upText.textContent = '上传';
        await paintThumb();
        applyTheme(loadTheme());
      } });
      up.prepend(upText);
      const clear = btn('清除', async () => {
        try {
          await Skins.clearImage(skin, k);
        } catch (e) {
          toast('error', errText(e));
        }
        await paintThumb();
        applyTheme(loadTheme());
      }, small);
      paintThumb();
      return el('div', {
        style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 0', borderBottom: '1px solid var(--SmartThemeBorderColor, #444)' },
      }, [
        thumb,
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { textContent: label, style: { fontWeight: 'bold', fontSize: '0.92em' } }),
          muted(hint, { lineHeight: '1.45' }),
        ]),
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px', flexShrink: '0' } }, [up, clear]),
      ]);
    };
    box.append(field('图片素材', ...Skins.SLOTS.map(slotRow)));

    // 自定义 CSS（以后需要更细的调整时用）
    const css = el('textarea', {
      className: 'text_pole', rows: 6, placeholder: '#xfw-root .xfw-tab { … }',
      style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical', fontFamily: 'monospace', fontSize: '0.85em' },
    });
    css.value = skin.css || '';
    box.append(el('details', {}, [
      el('summary', { textContent: '高级：自定义 CSS（不用管也行）', style: { fontSize: '0.85em', opacity: '0.75', cursor: 'pointer', padding: '2px 0' } }),
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px' } }, [
        css,
        btn('保存 CSS', () => {
          skin.css = css.value;
          refresh();
          toast('success', 'CSS 存好啦');
        }, { ...small, alignSelf: 'flex-end' }),
      ]),
    ]));

    // 导出 / 删除
    box.append(el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '4px' } }, [
      btn('导出皮肤文件', async () => {
        try {
          await Skins.exportSkin(skin);
          toast('success', '已导出，换手机时在「导入皮肤」里选这个文件');
        } catch (e) {
          toast('error', '导出失败：' + errText(e));
        }
      }, small),
      btn('删除这个皮肤', async () => {
        if (!(await askConfirm(`删除皮肤「${skin.name}」？`, ['放进去的图片也会一起删掉（导出过的文件不受影响）。']))) return;
        await Skins.remove(skin.id);
        setMode('day');
        toast('info', `已删除：${skin.name}`);
        settingsHome(pane);
      }, small),
    ]));
  }

  return { mount, loadLooks, currentName, swatch, settings: (pane, back) => settingsHome(pane, back) };
});

// ==========================================================
//  绑定预设：一张卡记一套「预设 + 每一条的开关 + 柏宝箱分组供电」，进这张卡就照着换回去
//  · 进没绑的卡、群聊：换回「平时的样子」（进绑定卡之前的那套）
//  · 绑了以后手动动过开关，不会自动记进去；下次进来还是绑定时的样子。离开时的样子另外留一份（l），档案里点一下就能换成它
//  存在 extensionSettings.xf_workbench.presetBind：
//  { cards: { 头像: { p: 预设, e: '10-1…', g: '10', at, l: 离开时动过的样子 } }, dict: { 预设: { e: [[id, 名字]…], g: [[id, 名字]…] } }, base: 平时的样子, on: 正照着哪张卡 }
//  开关按 dict 里的顺序压成一串 1 / 0（- 是当时没有这条），几百张卡也不占地方
// ==========================================================
const Bind = (() => {
  const data = () => {
    const c = ctx();
    if (!c.extensionSettings) return { cards: {}, dict: {}, base: null, on: '' };
    const s = c.extensionSettings.xf_workbench && typeof c.extensionSettings.xf_workbench === 'object' ? c.extensionSettings.xf_workbench : (c.extensionSettings.xf_workbench = {});
    const b = s.presetBind && typeof s.presetBind === 'object' ? s.presetBind : (s.presetBind = {});
    for (const k of ['cards', 'dict']) if (!b[k] || typeof b[k] !== 'object') b[k] = {};
    if (b.base === undefined) b.base = null;
    if (typeof b.on !== 'string') b.on = '';
    return b;
  };
  const save = () => ctx().saveSettingsDebounced?.();
  const pack = (B, snap) => {
    const d = B.dict[snap.preset] || (B.dict[snap.preset] = { e: [], g: [] });
    const line = (list, map) => {
      const at = new Map(list.map(([id], i) => [id, i]));
      for (const [id, x] of map) {
        if (!at.has(id)) {
          at.set(id, list.length);
          list.push([id, x.n]);
        } else if (x.n) list[at.get(id)][1] = x.n;
      }
      return list.map(([id]) => (map.has(id) ? (map.get(id).on ? '1' : '0') : '-')).join('').replace(/-+$/, '');
    };
    return { p: snap.preset, e: line(d.e, snap.e), g: line(d.g, snap.g), at: Date.now() };
  };
  const unpack = (B, x) => {
    const d = B.dict[x.p] || { e: [], g: [] };
    const map = (list, str) => new Map(list.map(([id, n], i) => [id, { n, on: str[i] === '1', has: str[i] === '1' || str[i] === '0' }]).filter(([, v]) => v.has));
    return { preset: x.p, e: map(d.e, String(x.e || '')), g: map(d.g, String(x.g || '')) };
  };
  // 没有卡再用的预设，名单也不留
  const tidy = (B) => {
    const used = new Set(Object.values(B.cards).flatMap((x) => [x.p, x.l?.p]));
    if (B.base) used.add(B.base.p);
    for (const k of Object.keys(B.dict)) if (!used.has(k)) delete B.dict[k];
  };
  const curAv = () => (ctx().groupId ? null : Cards.currentCardAvatar?.() || null);
  const nameOf = (av) => (ctx().characters || []).find((x) => x && x.avatar === av)?.name || '这张卡';
  const count = (snap) => [...snap.e.values()].filter((x) => x.on).length;
  const get = (av) => {
    const B = data();
    const x = B.cards[av];
    return x ? { ...unpack(B, x), at: x.at, left: x.l ? unpack(B, x.l) : null } : null;
  };
  const same = (d) => !!d && !d.preset && !d.n;

  let usual = null; // 进这张没绑的卡时的样子：第一次绑的时候，它就是「平时的样子」
  let last = null; // 这次打开酒馆期间，上一次处理过的是哪张卡
  let line = Promise.resolve(); // 一件件来，换到一半又切卡也不会打架
  const queue = (fn) => (line = line.then(fn, fn).catch((e) => {
    console.warn('[工作台] 绑定预设', e);
    toast('error', '换预设没成功：' + errText(e));
  }));

  async function wear(av, quiet) {
    const snap = get(av);
    if (!snap) return null;
    const rs = await Presets.applySnap(snap);
    const B = data();
    if (rs.missing || rs.kept) { // 没换成：现在不算「照着这张卡」，离开时也就不用比
      B.on = '';
      save();
    } else if (av === curAv()) B.on = av;
    if (rs.missing) {
      if (B.base) await Presets.applySnap(unpack(B, B.base)).catch(() => null); // 找不到就当没绑，用平时的
      toast('warning', `「${nameOf(av)}」绑的预设「${snap.preset}」找不到了，先用平时的。去它的档案里改绑一下吧`);
    }
    else if (rs.kept) toast('info', '没换预设。去预设里点「保存」以后，再进来就会换');
    else if (rs.power) toast('warning', '条目换好了，柏宝箱的分组供电没换成：' + rs.power);
    else if (!quiet && (rs.switched || rs.n)) toast('success', `换上「${nameOf(av)}」绑的预设：${snap.preset}${rs.n ? `（调了 ${rs.n} 处开关）` : ''}`);
    return rs;
  }
  // 离开一张绑定的卡：在里面动过开关、又没更新快照的，留一份离开时的样子
  async function leave(B) {
    const x = B.cards[B.on];
    if (!x) return;
    const snap = unpack(B, x);
    const d = await Presets.diff(snap);
    if (!d || !Presets.allNames().includes(x.p)) return;
    const had = !!x.l;
    delete x.l;
    if (same(d)) return had && save();
    const now = await Presets.snapshot();
    if (!now) return;
    const { p, e, g } = pack(B, now);
    x.l = { p, e, g };
    save();
    toast('info', `「${nameOf(B.on)}」里动过的${d.preset ? '预设' : ` ${d.n} 处开关`}没有记进绑定。想留着，去它的档案「绑定预设」里点一下`);
  }
  async function goUsual(B, why) {
    const base = unpack(B, B.base);
    const rs = await Presets.applySnap(base);
    if (rs.kept) return toast('info', '没换预设。去预设里点「保存」以后，再切一次卡就会换回平时的');
    B.base = null;
    B.on = '';
    tidy(B);
    save();
    if (!rs.missing && (rs.switched || rs.n)) toast('info', `${why}换回平时的预设：${base.preset}`);
    else if (why) toast('success', '拿掉啦');
  }
  let timer = 0;
  let tries = 0;
  const soon = (ms = 250) => {
    clearTimeout(timer);
    timer = setTimeout(() => queue(onChat), ms);
  };
  // 酒馆刚打开时预设可能还没读好：等一等再来，最多等十几秒
  const later = () => { if (++tries < 9) soon(1500); };
  async function onChat() {
    const c = ctx();
    const av = curAv();
    if (!av && !c.groupId) return; // 关掉聊天、在首页：不动
    const key = av || 'group:' + c.groupId;
    if (key === last || !Presets.usable?.()) return;
    const B = data();
    if (B.on && B.base && (B.on !== av || !last)) await leave(B);
    if (av && B.cards[av]) {
      if (!B.base) {
        const now = await Presets.snapshot();
        if (!now) return later();
        tries = 0;
        B.base = pack(B, now);
      }
      B.on = av;
      last = key;
      save();
      await wear(av);
    } else {
      last = key;
      if (B.base) {
        // 在绑定的卡里自己换过预设：那就按你换的来，不再换回去
        const was = B.on && B.cards[B.on];
        if (was && Presets.nowName() !== was.p && Presets.allNames().includes(was.p)) {
          B.base = null;
          B.on = '';
          tidy(B);
          save();
        } else await goUsual(B, '');
      }
      usual = await Presets.snapshot();
      if (!usual) {
        last = null;
        later();
      } else tries = 0;
    }
  }
  // 绑：不给快照就是把现在这样子记下来
  async function put(av, snap) {
    const now = await Presets.snapshot();
    const use = snap || now;
    if (!use) throw new Error('读不到现在的预设');
    const B = data();
    const here = av === curAv();
    if (here && !B.base) B.base = pack(B, usual || now || use);
    if (here) B.on = av;
    B.cards[av] = pack(B, use);
    tidy(B);
    save();
    if (here && snap) await wear(av, true);
    return use;
  }
  async function off(av) {
    const B = data();
    delete B.cards[av];
    save();
    if (av === curAv() && B.base) {
      await goUsual(B, '拿掉啦，');
      usual = await Presets.snapshot();
    } else {
      tidy(B);
      toast('success', '拿掉啦');
    }
  }
  const usersOf = (preset) => Object.values(data().cards).filter((x) => x.p === preset).length;
  // 预设更新换了名字：绑着旧名字的卡一起改过来，开关照旧（条目 id 变了就按名字对）
  function move(from, to) {
    const B = data();
    let n = 0;
    for (const [av, x] of Object.entries(B.cards)) {
      if (x.p !== from) continue;
      const left = x.l && x.l.p === from ? { ...pack(B, { ...unpack(B, x.l), preset: to }) } : x.l;
      B.cards[av] = { ...pack(B, { ...unpack(B, x), preset: to }), at: x.at, ...(left ? { l: left } : {}) };
      n++;
    }
    if (B.base?.p === from) B.base = pack(B, { ...unpack(B, B.base), preset: to });
    tidy(B);
    save();
    return n;
  }
  function rename(a, b) {
    const B = data();
    if (last === a) last = b;
    if (B.on === a) B.on = b;
    if (!B.cards[a]) return;
    B.cards[b] = B.cards[a];
    delete B.cards[a];
    save();
  }
  function drop(av) {
    const B = data();
    if (!B.cards[av]) return;
    delete B.cards[av];
    tidy(B);
    save();
  }
  function init() {
    const c = ctx();
    const type = c.eventTypes?.CHAT_CHANGED || c.event_types?.CHAT_CHANGED || 'chat_id_changed';
    c.eventSource?.on?.(type, () => soon());
    soon(); // 工作台装上之前就开着聊天的，也看一眼
  }

  // ---------- 档案页：展开「绑定预设」那一格 ----------
  // repaint：绑定变了，田字格要重画；tune：去预设页调条目
  function panel(box, av, repaint, tune) {
    const here = av === curAv();
    const act = (fn) => () => queue(async () => {
      await fn();
      if (box.isConnected) repaint();
    });
    const link = (t, fn) => el('span', { className: 'xfw-linego', textContent: t, onclick: (ev) => { ev.stopPropagation(); fn(); } });
    const say = (t) => muted(t, { padding: '9px 0 0', lineHeight: '1.65', opacity: '0.7' });
    if (!Presets.usable?.()) return box.append(say('绑定预设管的是「聊天补全」的预设，现在用的 API 不是这一类。'));
    const snap = get(av);
    const now = Presets.nowName();
    const mainBtn = (t, fn) => el('div', { className: 'xfw-main', textContent: t, style: { flex: 'none', marginTop: '10px' }, onclick: act(fn) });
    const bindNow = async () => {
      const x = await put(av);
      toast('success', `绑好啦：${x.preset}，开着 ${count(x)} 条。以后进这张卡会自动换上`);
    };
    if (!snap) {
      box.append(say(here ? `现在用的是「${now}」。调好这张卡要的条目，点一下，预设和每一条的开关就都记下来，以后进这张卡自动换上；切到别的卡，再换回平时的样子。` : `把现在用的「${now}」和条目开关记给它，以后进这张卡就自动换上。`));
      box.append(mainBtn('记下现在这套', bindNow));
    } else {
      const gone = !Presets.allNames().includes(snap.preset);
      box.append(el('div', { className: 'xfw-line' }, [
        el('div', { style: { flex: '1', minWidth: '0', padding: '8px 0' } }, [
          el('div', { className: 'xfw-linev', textContent: snap.preset, style: { fontWeight: '600' } }),
          el('div', { className: 'xfw-quiet', textContent: `开着 ${count(snap)} 条 · ${new Date(snap.at).getMonth() + 1} 月 ${new Date(snap.at).getDate()} 日记的`, style: { marginTop: '3px' } }),
        ]),
        link('拿掉', act(() => off(av))),
      ]));
      const state = el('div');
      box.append(state);
      if (snap.left && Presets.allNames().includes(snap.left.preset)) {
        let n = 0;
        for (const k of ['e', 'g']) for (const [id, v] of snap.left[k]) if (snap[k].has(id) && snap[k].get(id).on !== v.on) n++;
        box.append(el('div', { className: 'xfw-line' }, [
          el('span', { className: 'xfw-linev', textContent: snap.left.preset !== snap.preset ? `上次离开时用的是「${snap.left.preset}」` : `上次在这里动过 ${n} 处，没记下来`, style: { opacity: '0.75' } }),
          link('记成那样', act(async () => { await put(av, snap.left); toast('success', '记下啦，以后进来就是那个样子'); })),
        ]));
      }
      if (gone) {
        const n = usersOf(snap.preset);
        state.append(say(`酒馆里找不到「${snap.preset}」了，是不是更新后换了名字？可以改绑到现在用的「${now}」，开关照旧，名字对得上的条目都会照着开关。`));
        state.append(mainBtn(n > 1 ? `${n} 张绑着它的卡一起改绑` : '改绑到现在这个', async () => {
          move(snap.preset, now);
          toast('success', n > 1 ? `${n} 张卡都改绑到「${now}」啦` : `改绑到「${now}」啦`);
          if (av === curAv()) await wear(av);
        }));
      } else if (here) {
        Presets.diff(snap).then((d) => {
          if (!state.isConnected || !d) return;
          if (same(d)) return state.append(say('现在就是这个样子。'));
          state.append(say(d.preset ? `现在用的是「${now}」，和绑的不一样。` : `现在有 ${d.n} 处开关和记下的不一样。`));
          state.append(el('div', { className: 'xfw-contbtns', style: { marginTop: '10px' } }, [
            el('div', { className: 'xfw-main', textContent: '更新成现在这样', onclick: act(async () => { await put(av); toast('success', '记下新的样子啦'); }) }),
            el('div', { className: 'xfw-side', textContent: '换回记下的', style: { padding: '0 16px' }, onclick: act(() => wear(av)) }),
          ]));
        }, () => {});
      } else state.append(el('div', { className: 'xfw-line', onclick: act(async () => { await put(av); toast('success', `换成现在这套啦：${now}`); }) }, [el('span', { className: 'xfw-linev', textContent: `换成现在用的这套（${now}）` })]));
    }
    if (here && tune) box.append(el('div', { className: 'xfw-line', onclick: tune, style: { marginTop: '6px' } }, [el('span', { className: 'xfw-linev', textContent: '去调条目' }), el('span', { className: 'xfw-liner', textContent: '›' })]));
    // 从别处抄一份：存过的开关方案、别的卡绑的那套
    const from = new Map();
    for (const x of Presets.schemes()) from.set(`方案 · ${x.name}（${x.preset}）`, x.snap);
    const B = data();
    for (const [k, x] of Object.entries(B.cards).sort((a, b) => b[1].at - a[1].at)) if (k !== av && Presets.allNames().includes(x.p)) from.set(`${nameOf(k)} 那套（${x.p}）`, unpack(B, x));
    if (from.size) {
      const list = el('div', { style: { display: 'none' } });
      const head = el('div', { className: 'xfw-line', onclick: () => { list.style.display = list.style.display === 'none' ? '' : 'none'; } }, [el('span', { className: 'xfw-linev', textContent: '用存过的方案，或者照抄别的卡' }), el('span', { className: 'xfw-liner', textContent: `${from.size} ›` })]);
      list.append(...bookPickList([...from.keys()], [], (k) => act(async () => {
        await put(av, from.get(k));
        toast('success', '绑好啦：' + k);
      })(), '找一套…', '没找到'));
      box.append(head, list);
    }
  }
  // ---------- 预设页：给正在聊的卡绑 ----------
  function bar(redraw) {
    const node = el('div', { className: 'xfw-bindbar', style: { display: 'none' } });
    const paint = async () => {
      const av = curAv();
      node.style.display = av ? '' : 'none';
      if (!av) return;
      const snap = get(av);
      const d = snap ? await Presets.diff(snap).catch(() => null) : null;
      const go = (fn, again) => () => queue(async () => {
        await fn();
        if (!node.isConnected) return;
        if (again) redraw();
        else await paint();
      });
      const line2 = (text, acts) => node.replaceChildren(ico('link'), el('span', { textContent: text }), ...acts.map(([t, fn]) => linkText(t, fn)));
      if (!snap) line2(`${nameOf(av)}还没绑预设`, [['记下现在这套', go(async () => { const x = await put(av); toast('success', `绑好啦：以后进「${nameOf(av)}」就自动换成现在这样（开着 ${count(x)} 条）`); })]]);
      else if (same(d)) line2(`已经记给${nameOf(av)}`, []);
      else line2(d?.preset ? `${nameOf(av)}绑的是「${snap.preset}」` : `和${nameOf(av)}记下的差 ${d?.n ?? '几'} 处`, [['更新', go(async () => { await put(av); toast('success', '记下新的样子啦'); })], ['换回去', go(() => wear(av), true)]]);
    };
    paint();
    return { node, paint };
  }
  return { init, get, count, panel, bar, usersOf, rename, drop, move, put, off };
})();

// ==========================================================
//  「当前」：这个聊天正在用什么
// ==========================================================
async function activeBooks() {
  const out = new Map();
  const add = (name, role) => {
    if (!name) return;
    if (!out.has(name)) out.set(name, []);
    if (!out.get(name).includes(role)) out.get(name).push(role);
  };
  const api = Books.api?.();
  const c = ctx();
  if (api?.getChar && Cards.currentCardAvatar?.()) {
    try {
      const w = await api.getChar();
      add(w?.primary, '本卡主');
      for (const n of w?.additional || []) add(n, '本卡附加');
    } catch (e) { /* 读不到就不列 */ }
  }
  try {
    const pAv = await Personas.currentAvatar?.();
    add(c.powerUserSettings?.persona_descriptions?.[pAv]?.lorebook, '人设');
  } catch (e) { /* 同上 */ }
  add(c.chatMetadata?.world_info, '聊天');
  if (api?.getGlobal) {
    try {
      for (const n of (await api.getGlobal()) || []) add(n, '全局');
    } catch (e) { /* 同上 */ }
  }
  return [...out].map(([name, roles]) => ({ name, roles }));
}

function boxRow({ face, title, sub, go, onClick, right, kind }) {
  return el('div', { className: 'xfw-boxrow' + (kind ? ' xfw-' + kind + 'row' : ''), onclick: onClick }, [
    face || null,
    el('div', { className: 'xfw-boxtext', style: { flex: '1', minWidth: '0' } }, [
      el('div', { className: 'xfw-boxtitle', textContent: title, style: { fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
      sub ? el('div', { className: 'xfw-boxsub', textContent: sub, style: { fontSize: '0.8em', opacity: '0.6', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }) : null,
    ]),
    right || null,
    go ? el('span', { className: 'xfw-go', textContent: go }) : null,
  ]);
}
const block = (label, children, extra, key) =>
  withKey(el('div', { className: 'xfw-block' }, [
    el('div', { className: 'xfw-blockhead', style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, [
      el('span', { className: 'xfw-label', textContent: label, style: { flex: '1' } }),
      extra || null,
    ]),
    ...children,
  ]), key);
function withKey(node, key) {
  if (key) node.dataset.k = key;
  return node;
}
const linkText = (text, onClick) =>
  el('span', {
    textContent: text, onclick: (ev) => { ev.stopPropagation(); onClick(); },
    style: { fontSize: '0.8em', color: 'var(--SmartThemeQuoteColor, #d6282f)', cursor: 'pointer', whiteSpace: 'nowrap' },
  });

// 小兔的空间（合作版：香菜大王 & g老师，小克接进工作台）
// 房间有自己固定的纸张配色，不跟皮肤变；未完的故事读真的存档、书房读卡的一句话悬念、信箱里是久别的角色写来的信（都是没有就说没有）
// 小兔的空间 · B。只在用户进门时装载表情。房间不依赖聊天、角色卡或模型。
const BunnyNook = (() => {
  const key = 'xf_workbench_bunny_room_v1';
  const marks = new Map([['cherry', '樱桃'], ['moon', '月牙'], ['leaf', '叶子']]);
  const frames = {
    hello:[16,12], curious:[412,12], think:[810,12],
    surprise:[8,410], giggle:[409,412], mail:[819,415],
    pat:[1,811], pout:[398,810], comfort:[827,821]
  };
  // 每格在 1254 × 1254 的原图上取 408 × 408。用独立坐标留住爪子和毯角。
  const css = `
#xfw-root .xfw-bunroom {
  --ink:#342d29; --base:#faf8f2; --line:#e5e0d5; --surface:#fffefa;
  background:var(--base);
  --ruby:var(--br-ruby,#c85242); --serif:"Songti SC","STSong","Noto Serif CJK SC",serif;
  --hero:clamp(108px,15.7vh,136px); --tiny:clamp(38px,5.8vh,48px);
  --space:clamp(16px,2.65vh,24px); --gap:12px;
  color:var(--ink); display:flex; flex-direction:column; box-sizing:border-box;
  flex:1 1 0%; min-height:0; min-width:0; overflow:auto; scrollbar-width:thin; overscroll-behavior:contain;
  -webkit-text-size-adjust:100%; text-shadow:none; border-radius:var(--xfw-radius,12px);
  transition:color .3s, background-color .3s; font-weight:400; letter-spacing:normal; line-height:1.5;
}
#xfw-root .xfw-bunroom[data-rest="yes"] {
  background:#20242c; --ink:#f5efe6; --base:#20242c; --surface:#292e38; --line:#454950; --ruby:#ffb8a2;
}
#xfw-root .xfw-bunroom [hidden] {display:none!important}
#xfw-root .xfw-bunroom *, #xfw-root .xfw-bunroom *::before,#xfw-root .xfw-bunroom *::after {box-sizing:border-box}
#xfw-root .xfw-bunroom button {
  appearance:none; -webkit-appearance:none; margin:0; padding:0; border:0; background:transparent; border-radius:10px;
  font:inherit; line-height:1.5; font-weight:400; text-shadow:none; color:inherit; text-align:center; box-shadow:none;
  width:auto; min-width:0; min-height:44px; display:inline-flex; justify-content:center; align-items:center;
  cursor:pointer; touch-action:manipulation; user-select:none; -webkit-user-select:none; -webkit-tap-highlight-color:transparent;
  transition:opacity .18s,transform .18s,border-color .18s;
}
#xfw-root .xfw-bunroom button:focus-visible {outline:2px solid var(--ink); outline-offset:2px}
#xfw-root .xfw-bunroom button:active {transform:scale(.972); opacity:.8}
#xfw-root .xfw-bunroom svg {display:block; width:18px; height:18px; flex-shrink:0; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round}
#xfw-root .xfw-bunroom .br-inner {width:min(100%,460px); align-self:center; padding:6px 3px 18px; display:flex; flex-direction:column; margin:auto 0; flex:none; min-width:0}
#xfw-root .xfw-bunroom .br-hero {display:flex; flex-direction:column; align-items:center; gap:0; text-align:center; padding-top:5px}
#xfw-root .xfw-bunroom .br-speech {
  display:flex; flex-direction:column; justify-content:center; align-items:center; min-height:68px;
  position:relative; padding:10px 21px; width:fit-content; max-width:min(100%,340px);
  background:var(--surface); border:1px solid var(--line); border-radius:21px;
  font-size:clamp(14px,.96em,17px); line-height:1.65; letter-spacing:.03em; text-wrap:balance;
  box-shadow:0 3px 8px #49372403; margin-bottom:16px;
}
#xfw-root .xfw-bunroom .br-speech::after {
  content:""; position:absolute; bottom:-5.6px; left:calc(50% - 5px);
  width:10px; height:10px; border-right:1px solid var(--line); border-bottom:1px solid var(--line);
  background:var(--surface); transform:rotate(45deg); border-bottom-right-radius:2px;
}
#xfw-root .xfw-bunroom .br-title {font-weight:500}
#xfw-root .xfw-bunroom .br-face {width:var(--hero); height:var(--hero); position:relative; display:flex; flex-direction:column; flex:none; margin-bottom:1px}
#xfw-root .xfw-bunroom .br-sticker {display:block; background:var(--atlas) 1.89125% 1.41844%/307.352941% auto no-repeat; flex:none; pointer-events:none; font-style:normal}
#xfw-root .xfw-bunroom .br-art {position:absolute; inset:0}
#xfw-root .xfw-bunroom .br-art[data-face="smile"], #xfw-root .xfw-bunroom .br-art[data-face="sleep"] {background-image:var(--blanket); background-size:200% auto}
#xfw-root .xfw-bunroom .br-face button {width:100%; flex:1; z-index:1; border-radius:24%}
#xfw-root .xfw-bunroom .br-face .br-ear {flex:0 0 41%}
#xfw-root .xfw-bunroom .br-face:active .br-art {transform:translateY(2px)}
#xfw-root .xfw-bunroom .br-rail {display:flex; align-items:center; justify-content:center; gap:10px; margin-top:3px}
#xfw-root .xfw-bunroom .br-rail button {padding:0 7px; gap:7px; font-size:13px; letter-spacing:.02em; opacity:.82}
#xfw-root .xfw-bunroom .br-rail button svg {width:17px; height:17px}
#xfw-root .xfw-bunroom .br-rail .br-gift svg {color:var(--ruby)}
#xfw-root .xfw-bunroom .br-div {width:1px; height:12px; background:var(--ink); opacity:.2}
#xfw-root .xfw-bunroom .br-label {
  display:flex; align-items:center; gap:9px; height:19px; margin:var(--space) 2px 10px;
  font-size:12px; font-weight:400; letter-spacing:.1em; color:inherit; opacity:.68;
}
#xfw-root .xfw-bunroom .br-label:first-child {margin-top:calc(var(--space) * .55)}
#xfw-root .xfw-bunroom .br-label span {font:500 11px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif; letter-spacing:.2em}
#xfw-root .xfw-bunroom .br-label i {width:2px; height:2px; border-radius:50%; background:currentColor}
#xfw-root .xfw-bunroom .br-time {margin-left:auto; letter-spacing:.03em; font-variant-numeric:tabular-nums}
#xfw-root .xfw-bunroom .br-note, #xfw-root .xfw-bunroom .br-card, #xfw-root .xfw-bunroom .br-paper, #xfw-root .xfw-bunroom .br-row {
  width:100%; background:var(--surface); border:1px solid var(--line); border-radius:16px; text-align:left; position:relative;
}
#xfw-root .xfw-bunroom .br-note {gap:10px; padding:13px 12px 13px 16px; justify-content:flex-start; font-size:clamp(14px,.9em,16px); letter-spacing:.018em; line-height:1.75}
/* 小纸条整句都显示，不截断；最少留三行的高度，换一张时整页不会跳 */
#xfw-root .xfw-bunroom .br-note {min-height:calc(5.25em + 26px)}
#xfw-root .xfw-bunroom .br-noteText {flex:1; min-width:0; line-break:strict; overflow-wrap:anywhere; text-wrap:pretty}
#xfw-root .xfw-bunroom .br-pin {color:var(--ruby); align-self:center}
#xfw-root .xfw-bunroom .br-swap {font:inherit; letter-spacing:.06em; min-height:30px; margin:-6px -4px -6px 0; padding:0 4px 0 10px; border-left:1px solid color-mix(in srgb,var(--ink) 22%,transparent); border-radius:0; height:12px; min-height:12px; position:relative}
#xfw-root .xfw-bunroom .br-swap::after {content:""; position:absolute; inset:-14px -8px -12px -4px}
#xfw-root .xfw-bunroom .br-pin svg {height:17px; width:14px; fill:currentColor; stroke:none}
#xfw-root .xfw-bunroom .br-note>svg, #xfw-root .xfw-bunroom .br-row>svg {opacity:.45; width:15px; height:15px}
#xfw-root .xfw-bunroom .br-grid {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:var(--gap)}
#xfw-root .xfw-bunroom .br-card {display:flex; flex-direction:column; align-items:flex-start; justify-content:flex-start; padding:12px 15px 13px}
#xfw-root .xfw-bunroom .br-icon {width:var(--tiny); height:var(--tiny); margin-left:-2px; margin-bottom:6px}
#xfw-root .xfw-bunroom .br-think {background-position:95.74468% 1.41844%}
#xfw-root .xfw-bunroom .br-envelope {background-position:96.80851% 49.05437%}
#xfw-root .xfw-bunroom .br-curious {background-position:48.69976% 1.41844%}
#xfw-root .xfw-bunroom .br-heart {background-position:.1182% 95.86288%}
#xfw-root .xfw-bunroom .br-name {font-size:clamp(15px,1em,18px); letter-spacing:.035em; font-weight:500}
#xfw-root .xfw-bunroom .br-small {font-size:12px; letter-spacing:.02em; opacity:.64; margin-top:2px; overflow-wrap:anywhere}
#xfw-root .xfw-bunroom .br-mail[data-dot="yes"]::after {
  content:""; position:absolute; top:17px; right:17px; width:7px; height:7px; border-radius:50%; background:var(--ruby)
}
#xfw-root .xfw-bunroom .br-detail {display:flex; flex-direction:column; align-items:center; gap:15px; margin-top:12px; text-align:center}
#xfw-root .xfw-bunroom .br-paper {padding:20px 22px; display:flex; flex-direction:column; gap:12px}
#xfw-root .xfw-bunroom .br-kicker {font-size:13px; letter-spacing:.12em; opacity:.68}
#xfw-root .xfw-bunroom .br-copy {white-space:pre-line; font:500 clamp(16px,1.02em,19px)/1.95 var(--serif); letter-spacing:.028em; overflow-wrap:anywhere}
#xfw-root .xfw-bunroom .br-byline {align-self:flex-end; font-size:14px}
#xfw-root .xfw-bunroom .br-patterns, #xfw-root .xfw-bunroom .br-controls {display:flex; flex-wrap:wrap; align-items:center; gap:8px; justify-content:center}
#xfw-root .xfw-bunroom .br-option, #xfw-root .xfw-bunroom .br-next {border:1px solid var(--line); gap:6px; padding:0 14px; border-radius:26px; font-size:14px}
#xfw-root .xfw-bunroom .br-list {width:100%; display:grid; gap:10px}
#xfw-root .xfw-bunroom .br-row {padding:17px; justify-content:space-between; gap:8px; font-size:15px}
#xfw-root .xfw-bunroom .br-askimg {position:absolute; left:-72px; top:16%; width:54px; height:54px; border-radius:50%; object-fit:cover; border:3px solid var(--surface); box-shadow:0 3px 10px #3a2a1e22; background:var(--line); animation:br-float 3.4s ease-in-out infinite; pointer-events:none; z-index:2}
#xfw-root .xfw-bunroom .br-askname {position:absolute; left:calc(100% + 10px); top:28%; width:max-content; max-width:96px; padding:5px 10px; border-radius:12px; background:var(--surface); border:1px solid var(--line); font-size:12.5px; line-height:1.45; text-align:left; overflow-wrap:anywhere; animation:br-float 3.8s ease-in-out .5s infinite; pointer-events:none; z-index:2}
#xfw-root .xfw-bunroom .br-answers {display:flex; flex-wrap:wrap; justify-content:center; gap:8px 9px; max-width:330px; margin:8px 0 2px}
#xfw-root .xfw-bunroom .br-answers button {min-height:34px; padding:0 13px; border:1px solid var(--line); background:var(--surface); border-radius:18px; font-size:13px; letter-spacing:.03em; box-shadow:0 2px 6px #49372408; animation:br-float 3s ease-in-out infinite}
#xfw-root .xfw-bunroom .br-answers button:nth-child(2) {animation-delay:.45s}
#xfw-root .xfw-bunroom .br-answers button:nth-child(3) {animation-delay:.9s}
#xfw-root .xfw-bunroom .br-answers button:nth-child(4) {animation-delay:.25s}
#xfw-root .xfw-bunroom .br-answers button:nth-child(5) {animation-delay:.7s; opacity:.7}
#xfw-root .xfw-bunroom .br-asktags {max-width:344px}
#xfw-root .xfw-bunroom .br-asktags i {flex-basis:100%; height:0}
#xfw-root .xfw-bunroom .br-asktags button[data-on="yes"] {background:var(--ruby); border-color:var(--ruby); color:#fffefa}
#xfw-root .xfw-bunroom .br-asktags button:nth-child(n) {opacity:1}
#xfw-root .xfw-bunroom .br-asktags .br-askdone {border-color:var(--ink); padding:0 16px}
#xfw-root .xfw-bunroom .br-asktags .br-askdone:nth-child(n) {animation:none}
#xfw-root .xfw-bunroom .br-asktags .br-askdone[data-ready="yes"] {background:var(--ink); color:var(--base)}
#xfw-root .xfw-bunroom .br-answers .br-good {border-color:color-mix(in srgb,var(--ruby) 45%,var(--line)); color:var(--ruby)}
@keyframes br-float {0%,100% {transform:translateY(0)} 50% {transform:translateY(-4px)}}
#xfw-root .xfw-bunroom .br-shelves {width:100%; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px}
#xfw-root .xfw-bunroom .br-shelf {border:1px solid var(--line); border-radius:20px; font-size:13px; min-height:38px; padding:0 8px; letter-spacing:.03em}
#xfw-root .xfw-bunroom .br-from {font-size:12px; opacity:.58; letter-spacing:.03em; text-align:left; border-top:1px dashed var(--line); padding-top:9px; margin-top:2px}
#xfw-root .xfw-bunroom .br-from[data-card="yes"] {opacity:1; border:1px solid var(--line); border-radius:12px; padding:9px 12px 10px; background:var(--base); margin-top:4px; display:flex; flex-direction:column; gap:2px; cursor:pointer; position:relative}
#xfw-root .xfw-bunroom .br-fromkick {font-size:11.5px; opacity:.55; letter-spacing:.06em}
#xfw-root .xfw-bunroom .br-fromtitle {font-size:14.5px; font-weight:500; letter-spacing:.02em; padding-right:16px; overflow-wrap:anywhere}
#xfw-root .xfw-bunroom .br-fromsub {font-size:12px; opacity:.6}
#xfw-root .xfw-bunroom .br-fromsnip {font-size:12.5px; opacity:.75; line-height:1.6; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden}
#xfw-root .xfw-bunroom .br-from[data-card="yes"]::after {content:"›"; position:absolute; right:12px; top:50%; transform:translateY(-50%); opacity:.45; font-size:18px}
#xfw-root .xfw-bunroom .br-listhead {width:100%; display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:-4px}
#xfw-root .xfw-bunroom .br-listcap {font-size:12px; opacity:.6; letter-spacing:.06em; padding-left:4px}
#xfw-root .xfw-bunroom .br-more {min-height:30px; font-size:12.5px; opacity:.75; padding:0 4px; gap:3px}
#xfw-root .xfw-bunroom .br-chipcap {grid-column:1 / -1; font-size:12px; opacity:.6; text-align:left; letter-spacing:.06em; padding-left:4px}
#xfw-root .xfw-bunroom .br-mute {font-size:12.5px; opacity:.6; min-height:32px; padding:0 10px}
#xfw-root .xfw-bunroom .br-shelf[data-on="yes"] {background:var(--ink); color:var(--base); border-color:var(--ink)}
#xfw-root .xfw-bunroom .br-cover {display:flex; align-items:center; gap:13px; text-align:left}
#xfw-root .xfw-bunroom .br-coverimg {width:62px; height:62px; border-radius:14px; object-fit:cover; flex:none; border:1px solid var(--line); background:var(--line)}
#xfw-root .xfw-bunroom .br-covermeta {display:flex; flex-direction:column; gap:3px; min-width:0}
#xfw-root .xfw-bunroom .br-covername {font:600 17px/1.4 var(--serif); letter-spacing:.04em; overflow-wrap:anywhere}
#xfw-root .xfw-bunroom .br-coverstars {font-size:13px; letter-spacing:.12em; color:var(--ruby)}
#xfw-root .xfw-bunroom .br-rowtext {flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; text-align:left}
#xfw-root .xfw-bunroom .br-rowtitle {overflow-wrap:anywhere}
#xfw-root .xfw-bunroom .br-rowsub {font-size:12px; letter-spacing:.02em; opacity:.64; line-height:1.6; overflow-wrap:anywhere}
#xfw-root .xfw-bunroom .br-cta {border-radius:26px; padding:10px 23px; line-height:1.6; font-weight:500; background:var(--ink); color:var(--base); font-size:14px; letter-spacing:.045em}
#xfw-root .xfw-bunroom .br-close {font-size:13px; opacity:.72; min-width:80px; padding:0 10px}
#xfw-root .xfw-bunroom[data-view="quiet"] .br-face {width:144px; height:144px; margin:14px 0}
#xfw-root .xfw-bunroom[data-view="quiet"] .br-detail {margin-top:0; gap:7px}
#xfw-root .xfw-bunroom[data-view="quiet"] .br-art {filter:brightness(.92)}
#xfw-root .xfw-bunroom[data-view="quiet"] .br-cta {color:var(--ink); background:transparent; border:1px solid #f5efe64a}
#xfw-root .xfw-bunroom[data-view="quiet"] .br-close {color:#f9e0b7; opacity:1}
@media (hover:hover) {
  #xfw-root .xfw-bunroom .br-note:hover, #xfw-root .xfw-bunroom .br-card:hover, #xfw-root .xfw-bunroom .br-option:hover, #xfw-root .xfw-bunroom .br-row:hover {border-color:color-mix(in srgb,var(--ink) 34%,var(--line)); transform:translateY(-1px)}
  #xfw-root .xfw-bunroom .br-rail button:hover, #xfw-root .xfw-bunroom .br-close:hover {opacity:1}
}
@media (max-height:700px) {
  #xfw-root .xfw-bunroom {--space:14px; --tiny:37px; --gap:9px; --hero:108px}
  #xfw-root .xfw-bunroom .br-inner {padding-top:0; padding-bottom:10px}
  #xfw-root .xfw-bunroom .br-speech {min-height:58px; margin-bottom:11px; padding:6px 16px}
  #xfw-root .xfw-bunroom .br-note {padding-top:9px; padding-bottom:9px}
  #xfw-root .xfw-bunroom .br-card {padding-top:9px; padding-bottom:9px}
  #xfw-root .xfw-bunroom .br-icon {margin-bottom:3px}
  #xfw-root .xfw-bunroom .br-label {margin-bottom:6px}
}
@media (max-width:365px) {
  #xfw-root .xfw-bunroom .br-askimg {left:-62px; width:48px; height:48px}
  #xfw-root .xfw-bunroom .br-askname {max-width:82px; font-size:12px}
  #xfw-root .xfw-bunroom .br-option {gap:4px; padding:0 9px}
  #xfw-root .xfw-bunroom .br-card {padding-left:11px; padding-right:9px}
  #xfw-root .xfw-bunroom .br-speech {padding-left:13px; padding-right:13px}
}
@media (prefers-reduced-motion:reduce) {
  #xfw-root .xfw-bunroom, #xfw-root .xfw-bunroom * {animation:none!important; transition:none!important; transform:none!important}
  #xfw-root .xfw-bunroom .br-speech::after {transform:rotate(45deg)}
}
/* 一屏装下：放不下时 mount 里一级一级加 data-fit（1 收小，2 房间卡改横排，3 再收掉小标题） */
#xfw-root .xfw-bunroom[data-fit="1"], #xfw-root .xfw-bunroom[data-fit="2"], #xfw-root .xfw-bunroom[data-fit="3"] {--hero:104px; --tiny:36px; --space:12px; --gap:9px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-inner {padding-top:2px; padding-bottom:8px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-speech {min-height:52px; padding:6px 16px; margin-bottom:10px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-rail button {min-height:36px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-label {margin-bottom:6px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-note {padding:9px 12px 9px 14px; line-height:1.6}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-note {min-height:calc(4.8em + 18px)}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-card {padding:9px 12px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-icon {margin-bottom:3px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-detail {gap:11px; margin-top:6px}
#xfw-root .xfw-bunroom:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-paper {padding:14px 17px; gap:9px}
#xfw-root .xfw-bunroom:is([data-fit="2"],[data-fit="3"]) {--hero:92px; --tiny:34px}
#xfw-root .xfw-bunroom:is([data-fit="2"],[data-fit="3"]) .br-card {display:grid; grid-template-columns:var(--tiny) minmax(0,1fr); grid-template-rows:auto auto; column-gap:9px; align-items:center; padding:8px 10px}
#xfw-root .xfw-bunroom:is([data-fit="2"],[data-fit="3"]) .br-card .br-icon {grid-row:1 / span 2; margin:0}
#xfw-root .xfw-bunroom:is([data-fit="2"],[data-fit="3"]) .br-card .br-name {align-self:end; font-size:15px; line-height:1.35}
#xfw-root .xfw-bunroom:is([data-fit="2"],[data-fit="3"]) .br-card .br-small {align-self:start; margin-top:1px}
#xfw-root .xfw-bunroom:is([data-fit="2"],[data-fit="3"]) .br-mail[data-dot="yes"]::after {top:10px; right:10px}
#xfw-root .xfw-bunroom:is([data-fit="2"],[data-fit="3"]) .br-copy {line-height:1.8}
#xfw-root .xfw-bunroom[data-fit="3"] {--hero:80px; --space:8px; --gap:8px}
#xfw-root .xfw-bunroom[data-fit="3"] .br-note {min-height:0}
#xfw-root .xfw-bunroom[data-fit="3"] .br-label {display:none}
#xfw-root .xfw-bunroom[data-fit="3"] .br-home {display:flex; flex-direction:column; gap:var(--gap); margin-top:6px}
#xfw-root .xfw-bunroom[data-fit="3"] .br-home[hidden] {display:none}
#xfw-root .xfw-bunroom[data-fit="3"] .br-speech {min-height:44px; font-size:13.5px; line-height:1.55; margin-bottom:8px}
#xfw-root .xfw-bunroom[data-fit="3"] .br-answers {margin-top:5px; gap:6px 7px}
#xfw-root .xfw-bunroom[data-fit="3"] .br-answers button {min-height:30px; font-size:12.5px; padding:0 11px}
/* 关于你：两层书架。书的高和颜色深浅都跟着分数走（--v 0~1），名字放得下是底线 */
#xfw-root .xfw-bunroom .br-case {width:100%; background:var(--surface); border:1px solid var(--line); border-radius:16px; padding:15px 17px 13px; display:flex; flex-direction:column; gap:12px; text-align:left; position:relative}
#xfw-root .xfw-bunroom .br-casehead {display:flex; align-items:baseline; justify-content:space-between; gap:8px}
#xfw-root .xfw-bunroom .br-casetip, #xfw-root .xfw-bunroom .br-shelfname {font-size:12px; opacity:.6; letter-spacing:.04em}
#xfw-root .xfw-bunroom .br-shelfrow {display:flex; flex-direction:column; gap:7px}
#xfw-root .xfw-bunroom .br-spines {--full:calc(106px + var(--more,0px)); --low:calc(var(--len) * 12.8px + 15px); height:var(--full); display:flex; align-items:flex-end; gap:5px; padding:6px 6px 0; border-bottom:2px solid color-mix(in srgb,var(--ink) 62%,var(--surface)); box-sizing:content-box}
#xfw-root .xfw-bunroom .br-spine {
  flex:1 1 0; min-width:0; max-width:38px; min-height:0; padding:0; border:1px solid color-mix(in srgb,var(--ink) 42%,var(--surface)); border-bottom:0; border-radius:4px 4px 0 0;
  height:calc(var(--low) + (var(--full) - var(--low)) * var(--v));
  background:linear-gradient(color-mix(in srgb,var(--ink) 34%,transparent),color-mix(in srgb,var(--ink) 34%,transparent)) 0 5px/100% 1px no-repeat, color-mix(in srgb,var(--ruby) calc(6% + 44% * var(--v)),var(--surface));
}
#xfw-root .xfw-bunroom .br-spinename {font-size:12px; letter-spacing:.06em; line-height:1}
#xfw-root .xfw-bunroom .br-spine .br-spinename {writing-mode:vertical-rl; text-orientation:mixed; max-height:calc(100% - 14px); overflow:hidden; white-space:nowrap; margin-top:5px}
#xfw-root .xfw-bunroom .br-spine[aria-pressed="true"] {transform:translateY(-6px); border-color:var(--ink); border-bottom:1px solid var(--ink); font-weight:600}
#xfw-root .xfw-bunroom .br-inside {display:flex; flex-wrap:wrap; align-items:center; gap:6px}
#xfw-root .xfw-bunroom .br-inbook {min-height:28px; padding:0 10px; border:1px dashed color-mix(in srgb,var(--ink) 34%,var(--surface)); border-radius:6px}
#xfw-root .xfw-bunroom .br-inbook[aria-pressed="true"] {border:1px solid var(--ink); font-weight:600}
/* 气泡留三行的高度：点书换话的时候整页不会跳 */
#xfw-root .xfw-bunroom[data-view="about"] {--hero:94px}
#xfw-root .xfw-bunroom[data-view="about"] .br-speech {min-height:90px; margin-bottom:10px; padding-top:8px; padding-bottom:8px}
#xfw-root .xfw-bunroom[data-view="about"] .br-detail {margin-top:-13px; gap:12px}
#xfw-root .xfw-bunroom[data-view="about"] .br-face {z-index:1; pointer-events:none}
#xfw-root .xfw-bunroom[data-view="about"] .br-close {display:none}
#xfw-root .xfw-bunroom[data-view="about"] .br-line {white-space:pre-line}
#xfw-root .xfw-bunroom[data-view="about"]:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-spines {--full:calc(96px + var(--more,0px))}
#xfw-root .xfw-bunroom[data-view="about"]:is([data-fit="1"],[data-fit="2"],[data-fit="3"]) .br-detail {margin-top:-11px}
#xfw-root .xfw-bunroom[data-view="about"]:is([data-fit="2"],[data-fit="3"]) .br-case {padding:12px 14px 11px; gap:9px}
#xfw-root .xfw-bunroom[data-view="about"]:is([data-fit="2"],[data-fit="3"]) .br-spines {--full:calc(86px + var(--more,0px))}
#xfw-root .xfw-bunroom[data-view="about"][data-fit="3"] .br-speech {min-height:80px}
#xfw-root .xfw-bunroom[data-view="about"] .br-inner {padding-bottom:22px}
@media (max-height:650px) {
  #xfw-root .xfw-bunroom {--gap:8px; --space:11px}
  #xfw-root .xfw-bunroom .br-card {padding-top:7px; padding-bottom:7px}
  #xfw-root .xfw-bunroom .br-hero {padding-top:2px}
  #xfw-root .xfw-bunroom .br-note {padding-top:8px; padding-bottom:8px}
}
`;
  const view = `
<div class="br-inner">
  <div class="br-hero">
    <div class="br-speech" role="status" aria-live="polite" aria-atomic="true">
      <span class="br-title">你来啦。</span>
      <span class="br-line">等我一下，耳朵还夹在书里。</span>
    </div>
    <div class="br-face" role="group" aria-label="小兔">
      <img class="br-askimg" alt="" hidden>
      <span class="br-askname" hidden></span>
      <span class="br-art br-sticker" aria-hidden="true"></span>
      <button type="button" class="br-ear" aria-label="碰一碰耳朵"></button>
      <button type="button" class="br-pat" aria-label="摸摸小兔的头"></button>
    </div>
    <div class="br-answers" hidden>
      <button type="button" class="br-good" data-a="good">好玩！</button>
      <button type="button" data-a="ok">不赖嘛</button>
      <button type="button" data-a="meh">一般般</button>
      <button type="button" data-a="bad">不好玩</button>
      <button type="button" data-a="not">还没玩呢</button>
    </div>
    <div class="br-answers br-asktags" hidden></div>
    <div class="br-rail">
      <button type="button" class="br-gift"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d='M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4Z'/></svg><span class="br-giftlabel">送她一枚书签</span></button>
      <i class="br-div" aria-hidden="true"></i>
      <button type="button" class="br-lamp"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d='M7.4 3.5h9.2L20.4 13H3.6ZM12 13v7.5m-4.5 0h9M17.3 13v3.2'/></svg><span class="br-lamplabel">关灯</span></button>
    </div>
  </div>
  <div class="br-home">
    <div class="br-label"><span lang="en">TODAY</span><i></i>小纸条<time class="br-time"></time><button type="button" class="br-swap" hidden>换一张</button></div>
    <button type="button" class="br-note">
      <i class="br-pin" aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d='M5 2h14v20l-7-5-7 5Z' fill='currentColor' stroke='none'/></svg></i>
      <span class="br-noteText">等一下，小兔在翻你的存档…</span>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d='m9 5.5 6.5 6.5L9 18.5'/></svg>
    </button>
    <div class="br-label"><span lang="en">ROOMS</span><i></i>房间</div>
    <div class="br-grid">
      <button type="button" class="br-card br-book">
        <i class="br-sticker br-icon br-think" aria-hidden="true"></i>
        <span class="br-name">私人书房</span><span class="br-small br-bookn">小兔在整理书架…</span>
      </button>
      <button type="button" class="br-card br-mail" data-dot="yes">
        <i class="br-sticker br-icon br-envelope" aria-hidden="true"></i>
        <span class="br-name">信箱</span><span class="br-small br-unread">1 封新来信</span>
      </button>
      <button type="button" class="br-card br-stories">
        <i class="br-sticker br-icon br-curious" aria-hidden="true"></i>
        <span class="br-name">未完的故事</span><span class="br-small br-count">小兔在翻存档…</span>
      </button>
      <button type="button" class="br-card br-about">
        <i class="br-sticker br-icon br-heart" aria-hidden="true"></i>
        <span class="br-name">关于你</span><span class="br-small br-memory">小兔还记得</span>
      </button>
    </div>
  </div>
  <div class="br-detail" hidden>
    <div class="br-paper" hidden>
      <div class="br-cover" hidden>
        <img class="br-coverimg" alt="">
        <div class="br-covermeta"><span class="br-covername"></span><span class="br-coverstars"></span></div>
      </div>
      <div class="br-kicker"></div>
      <div class="br-copy"></div>
      <div class="br-byline" hidden></div>
      <div class="br-from" hidden></div>
    </div>
    <div class="br-patterns" hidden>
      <button type="button" class="br-option br-cherry"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx='6.5' cy='16.2' r='3.8'/><circle cx='17.4' cy='17.6' r='3.8'/><path d='M6.5 12.4c4-1.2 6-5 6.3-10 0 0 4.6 3.2 4.6 11.4M12 6C9.6 2.8 6.4 3 3.5 4.3 6 8 9 8 12 6Z'/></svg>樱桃</button>
      <button type="button" class="br-option br-moon"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d='M20.9 14.1a9.3 9.3 0 0 1-11-11A9.2 9.2 0 1 0 20.9 14.1Z'/></svg>月牙</button>
      <button type="button" class="br-option br-leaf"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d='M6.4 17.7C-2 8.6 9.1 5.1 20.8 3.3c-1.1 10.5-3.9 19.9-14.4 14.4ZM3 21 14.7 9.3'/></svg>叶子</button>
    </div>
    <div class="br-listhead" hidden><span class="br-listcap"></span><button type="button" class="br-more"></button></div>
    <div class="br-case" hidden></div>
    <div class="br-list" hidden></div>
    <div class="br-shelves" hidden></div>
    <div class="br-controls">
      <button type="button" class="br-cta" hidden>继续</button>
      <button type="button" class="br-next" hidden>换一本</button>
    </div>
    <button type="button" class="br-mute" hidden></button>
    <button type="button" class="br-close">回到房间</button>
  </div>
</div>
`;
  const replies = {
    ear: [
      [['curious','嗯？','你想说悄悄话吗？'], ['surprise','哎呀。','耳朵怕痒，摸头顶吧。']],
      [['curious','等等。','我有两只耳朵，你得说两遍。'], ['giggle','别挠啦。','我刚才听到哪儿了？']],
      [['pout','哼。','耳朵今天休假，脑袋还上班。'], ['curious','嗯？','我两只耳朵听出了两个意思。']]
    ],
    pat: [
      [['pat','谢谢你。','蝴蝶结也给我扶正了。'], ['giggle','好痒呀。','刚梳好的毛，又翘起来了。']],
      [['pat','还有这边。','这边也摸一下，好不好？'], ['giggle','我没笑。','是蝴蝶结在抖。']],
      [['pat','手先别收走。','我还有一只耳朵没轮到。'], ['giggle','就一会儿。','借你的手心靠一靠。']]
    ]
  };
  // 三段相处经历，无签到、次数或时间门槛。无法使用本地存储时仅在本页保留。
  let memory;
  function read() {
    if (!memory) {
      const saved = lsGet(key, null);
      memory = {
        mark: marks.has(saved?.mark) ? saved.mark : '',
        letter: saved?.letter === true,
        story: saved?.story === true
      };
    }
    return memory;
  }
  function remember(update) {
    Object.assign(read(), update);
    lsSet(key, memory);
  }
  // live：扩展里传进来的真数据，{ stories: 找未完的故事的 Promise, enter: 切进存档 }；预览里不传，就只有示例
  function mount(box, previewClock, live) {
    const m = read();
    /* EXTENSION */
    box.innerHTML = '<style>' + css + '</style>' + view;
    for (const [prop, name] of [['--atlas','faces.webp'], ['--blanket','blanket.webp']]) {
      const url = new URL('assets/bunny-room/' + name, EXT_URL).href;
      box.style.setProperty(prop, 'url(' + JSON.stringify(url) + ')');
    }
    /* END EXTENSION */
    const get = part => box.querySelector('.br-' + part);
    const put = (part, value) => { get(part).textContent = value; };
    const on = (part, action) => { get(part).onclick = action; };
    const show = (part, visible) => { get(part).hidden = !visible; };
    const art = get('art');
    const clock = previewClock || get('time');
    function tick() {
      const now = new Date();
      clock.textContent = String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0');
      if (box.isConnected && !box.hidden && P.setTimeout) {
        P.setTimeout(() => {
          if (box.isConnected && !box.hidden && box.brTick === tick) tick();
        }, 60050 - now.getSeconds()*1000 - now.getMilliseconds());
      }
    }
    box.brTick = tick;
    tick();
    let page, beforeRest, lastLine = '', giftHere = false, returnFocus;
    // 一屏装下：先按最宽松的排，放不下就一级一级收（最多三级），还放不下才让它滚动
    function fit() {
      if (!box.isConnected || !box.clientHeight) return;
      box.dataset.fit = '0';
      box.style.removeProperty('--hero');
      box.style.removeProperty('--space');
      box.style.removeProperty('--more');
      let lv = 0;
      while (lv < 3 && box.scrollHeight > box.clientHeight + 2) box.dataset.fit = String(++lv);
      // 收紧以后下面还空着的，把空出来的地方还给小兔和行距，整页往下铺开
      const slack = box.clientHeight - box.querySelector('.br-inner').offsetHeight;
      if (page?.taste) box.style.setProperty('--more', Math.max(0, Math.min(34, Math.floor(slack / page.taste.shelves.length) - 1)) + 'px'); // 空出来的地方给书架，书高一点更看得出差别
      if (!lv || page?.id !== 'home' || slack < 24) return;
      const hero = [0, 104, 92, 80][lv];
      const space = [0, 12, 12, 8][lv];
      box.style.setProperty('--hero', Math.round(hero + Math.min(34, slack * 0.4)) + 'px');
      box.style.setProperty('--space', Math.round(space + Math.min(12, slack * 0.14)) + 'px');
      if (box.scrollHeight > box.clientHeight + 2) {
        box.style.removeProperty('--hero');
        box.style.removeProperty('--space');
      }
    }
    if (P.ResizeObserver) {
      let lastH = 0;
      const ro = new P.ResizeObserver(() => {
        if (!box.isConnected) return ro.disconnect();
        if (box.clientHeight !== lastH) {
          lastH = box.clientHeight;
          fit();
        }
      });
      ro.observe(box);
    }
    const B = live?.book || null;
    const LT = live?.letters || null;
    let cur = null; // 书房里正在念的那本
    let real = null, loading = !!live?.stories, waiting = false;
    const mine = () => (real && real.length ? real : null);
    const away = (s) => {
      const days = Math.floor((Date.now() - s.last) / 864e5);
      return days < 1 ? '今天刚来过' : days === 1 ? '昨天才来过' : days < 60 ? days + ' 天没回去了' : days < 365 ? Math.floor(days / 30) + ' 个多月没回去了' : '一年多没回去了';
    };
    const already = (s) => { const t = away(s); return /天|月|年/.test(t) && !/^今天|^昨天/.test(t) ? '已经' + (/^\d/.test(t) ? ' ' : '') + t : t; };
    // 从后往前截一段；截掉了开头的「就补回来，原文自带引号的就不再套一层
    // 截短后括号配对：对白引号缺了开头就补上；方括号、圆括号缺了开头，就把多出来的那个收尾去掉
    const balance = (x) => {
      let v = x;
      for (const [a, b] of [['「', '」'], ['『', '』'], ['“', '”']]) if (v.split(b).length > v.split(a).length) v = a + v;
      for (const [a, b] of [['[', ']'], ['【', '】'], ['（', '）'], ['(', ')']]) if (v.split(b).length > v.split(a).length) v = v.replace(b, '');
      return v;
    };
    const cut = (t, n) => balance(t.length > n ? '…' + t.slice(-n) : t);
    const quote = (t) => (/[「」]/.test(t) ? t : '「' + t + '」');
    const stopAt = (s, n) => {
      if (s.note) return '停在「' + cut(s.note, n) + '」';
      if (!s.snip) return '讲到一半';
      const q = cut(s.snip.replace(/^…/, ''), n);
      return /^「[^「」]*」$/.test(q) || !/[「」]/.test(q) ? '停在' + quote(q) : '停在：' + q;
    };
    if (live?.stories) {
      Promise.resolve(live.stories).then((list) => { real = Array.isArray(list) ? list : []; }, () => { real = []; }).then(() => {
        loading = false;
        if (!box.isConnected || !page) return;
        if (page.id === 'home') {
          homeBits();
          fit();
        } else if (page.id === 'stories') {
          if (waiting) openNote();
          else stories();
        }
        waiting = false;
      });
    }
    function say(face, heading, line) {
      const pair = face === 'smile' || face === 'sleep';
      const [x,y] = pair ? [face === 'sleep' ? 846 : 0,0] : frames[face];
      art.dataset.face = face;
      art.style.backgroundPosition = (x/846*100) + '% ' + (y/846*100) + '%';
      put('title',heading);
      put('line',line);
    }
    function showButton(part, pair) {
      show(part,!!pair);
      if (pair) { put(part,pair[0]); on(part,pair[1]); }
      else on(part,null);
    }
    function panel(state) {
      const was = page;
      const home = state.id === 'home', quiet = state.id === 'quiet';
      if (was?.id === 'home' && !home) returnFocus = doc.activeElement;
      page = state;
      live?.onPage?.(state.id);
      box.dataset.view = state.id;
      box.dataset.rest = quiet ? 'yes' : 'no';
      show('rail', !quiet && !state.taste);
      show('gift',home);
      show('div',home);
      show('home',home);
      show('detail',!home);
      show('paper',!!state.paper);
      show('patterns',state.id === 'choose');
      show('list',state.id === 'stories' || state.id === 'mailbox' || state.id === 'mailhist');
      show('case',!!state.taste);
      if (state.taste) paintCase(state.taste);
      show('listhead',!!state.head);
      if (state.head) {
        put('listcap',state.head[0] || '');
        showButton('more',state.head[1]);
      }
      show('from',!!state.from);
      paintFrom(state.from);
      show('shelves',!!state.chips);
      if (state.chips) paintChips(state.chips);
      show('cover',!!state.cover);
      if (state.cover) {
        get('coverimg').src = state.cover.thumb;
        put('covername',state.cover.name);
        const st = Math.round(state.cover.stars || 0);
        put('coverstars',st ? '★'.repeat(st) + '☆'.repeat(Math.max(0, 5 - st)) : '还没打过星');
      }
      show('controls',!!state.action || !!state.next);
      if (state.paper) {
        const [title, text, signature] = state.paper;
        put('kicker',title); put('copy',text);
        show('byline',!!signature); put('byline',signature || '');
      }
      showButton('cta',state.action);
      showButton('next',state.next);
      showButton('mute',state.mute);
      put('close',quiet ? '开灯' : '回到房间');
      paintAsk();
      say(...state.say);
      box.scrollTop = 0;
      fit();
      if (was && doc.activeElement?.matches?.(':focus-visible')) {
        const target = home ? returnFocus : (state.id === 'choose' ? get('cherry') : state.id === 'stories' ? get('one') : get(state.action ? 'cta' : 'close'));
        if (target && !target.hidden) target.focus({preventScroll:true});
      }
    }
    // ---------- 小纸条：每次进门、点「换一张」换一件小事；看完回来还是原来那张 ----------
    const NT = live?.notes || null;
    let note = null;
    const storyNotes = () => (mine() || []).map((x, i) => ({ k:'story:' + x.av + '/' + x.id, kind:'story', go:{story:i},
      t:bookMark(x.name) + stopAt(x, 22) + '，' + (x.going ? '你说过还没完。' : already(x) + '。') + '要回去看看吗？' }));
    function paintNote(again) {
      if (!again && !note && live?.note) note = live.note; // 「今天」页上那张，走进来还是同一张
      if (again || !note) {
        note = NT?.pick(storyNotes()) || storyNotes()[0] || null;
        if (note) live?.onNote?.(note); // 换了就告诉外面：再进门、回「今天」看到的都是这张
      }
      show('swap',!!NT && !!note);
      put('noteText',note ? note.t : loading ? '等一下，小兔在翻你的存档…' : '书签先留在这里。换我给你念个开头，你猜猜，今天我挑了哪本书？');
      on('note',() => openNote());
    }
    function openNote() {
      const go = note?.go;
      if (!go) return loading ? stories() : book();
      if (go.story != null) {
        // 存档可能还没翻好，或者顺序变了：按存档认，不按第几个
        const i = (mine() || []).findIndex((x) => 'story:' + x.av + '/' + x.id === note.k);
        if (i >= 0) return story(i);
        waiting = loading;
        return stories();
      }
      if (go.book) return B?.count() ? nextBook(go.book) : book();
      if (go.ach) return live?.companion?.({ view:'ach', ach:go.ach });
      if (go.report) return live?.companion?.({ view:'report' });
      const c = NT.card(go.card);
      if (!c) return paintNote(true);
      const lines = { never:['surprise','就是这本！','书脊都还是新的。'], new:['hello','新来的！','它还有点怕生。'], said:['pat','是你写的呀。','我一直收着呢。'], mood:['giggle','我记得的！','那只小兔还贴在上面。'] };
      panel({id:'notecard',say:lines[note.kind] || ['curious','想起来了吗？','我把它抽出来给你看看。'],
        paper:[c.meta,c.sum || '这张卡还没有简介。'],cover:c,
        action:['去见他',() => {
          Promise.resolve(NT.open(c.av)).catch((e) => say('pout','哎呀，门没推开。',String(e?.message || e || '')));
        }],
        next:live?.profile ? ['看看档案',() => live.profile(c.av)] : null});
    }
    // 「未完的故事」那格的小字
    function homeBits() {
      const R = mine();
      put('count',R ? R.length + ' 个故事待续' : loading ? '小兔在翻存档…' : '还没有');
      paintNote(false);
    }
    function home() {
      const hour = new Date().getHours();
      const night = hour >= 21 || hour < 6;
      homeBits();
      put('giftlabel',m.mark ? '上次的书签呢？' : '送她一枚书签');
      mailBits();
      put('memory',B?.taste ? '小兔眼里的你' : '小兔还记得');
      const n = B ? B.count() : 0;
      put('bookn',n ? n + ' 本书' : '书架还空着');
      const asked = B?.taken();
      const welcome = asked ? ['curious','玩得怎么样呀？','你上回从书房挑走的《' + asked.name + '》。'] :
        follow ? askWhy() :
        LT?.unread() ? ['mail','有你的信！','是很久没见的人寄来的。'] : night ? ['smile','这么晚还没睡呀？','那就分你一半毯子吧。'] :
        !m.mark ? ['hello',hour < 11 ? '早呀，你来啦。' : '你来啦。','等我一下，耳朵还夹在书里。'] :
        giftHere ? ['hello','坐我旁边吧。','我有一页想念给你听。'] : ['hello','你又来啦。','等我把耳朵从书里抽出来。'];
      panel({id:'home',say:welcome});
    }
    function choose() {
      panel({id:'choose',say:['surprise','给我的？','你想在书签上画什么呀？']});
    }
    function give(id) {
      remember({mark:id}); giftHere = true;
      panel({id:'gift',say:['pat','那我收下啦。','这枚' + marks.get(id) + '书签，我可舍不得再分出去了。'],
        action:['一起读一会儿',book]});
    }
    function reveal() {
      if (!m.mark) { choose(); return; }
      panel({id:'memory',say:['giggle','你看，' + marks.get(m.mark) + '还在。','我一直把它留在第一页。'],
        paper:['扉页上有一行小字','「这是你头一回来看我的那天。」','小兔'],
        action:['怎么不用它夹书？',() => panel({id:'secret',say:['pat','拿来夹页，天天都得换地方。','我想让它留在第一页。'],action:['一起读一会儿',book]})]});
    }
    // ---------- 关于你：小兔眼里的你 ----------
    // 猜口味的分数摆成两层书：书越高，越合她胃口；点一本，说说为什么
    function about() {
      const t = B?.taste?.();
      if (!t || t.played < 3 || !t.shelves.length) {
        if (!B?.taste) return diary();
        panel({id:'aboutnew',say:['curious','我还不太了解你。','多陪我坐一会儿，好不好？'],
          paper:['小兔眼里的你','这里的书架还空着。\n多玩几张卡、打打星，我就慢慢认得你啦。'],
          next:['小兔的手记',diary]});
        return;
      }
      const best = t.shelves[0].tags[0], also = t.shelves[1]?.tags[0];
      const lines = [];
      if (t.share >= 4 && t.played >= 5) lines.push(['giggle','你呀，','十本里有 ' + Math.min(9, t.share) + ' 本都是' + t.root + '。']);
      if (best.n >= 4) lines.push(['pat','「' + best.tag + '」那几本，','都快被你翻旧了。']);
      lines.push(also ? ['giggle','见到「' + best.tag + '」就走不动路，','有「' + also.tag + '」就更走不动了。'] : ['giggle','见到「' + best.tag + '」就走不动路，','我都看在眼里。']);
      panel({id:'about',say:lines[Math.floor(Math.random() * lines.length)],taste:t,
        action:['小兔的手记',diary],next:['回到房间',home]});
    }
    const clip = (n, k) => ([...n].length > k ? [...n].slice(0, k).join('') + '…' : n);
    const why = (x, inner) => {
      const said = '玩过 ' + x.n + ' 张' + (x.stars ? '，平均 ' + (Math.round(x.stars * 10) / 10) + ' 星' : '，还没打过星') + (!inner && x.said > 0.05 ? '，你还说过好玩' : x.said < -0.05 ? '，你说过不太喜欢' : '');
      const days = x.last ? Math.floor((Date.now() - x.last) / 864e5) : 0;
      const more = inner ? '就先放在最里面啦。' : days >= 30 ? '不过 ' + (days < 60 ? days + ' 天' : days < 365 ? Math.floor(days / 30) + ' 个多月' : '一年多') + '没碰了，会慢慢往里挪。' : x.top ? '聊得最多的是' + bookMark(clip(x.top, 10)) + '。' : '';
      return said + '。' + (more ? '\n' + more : '');
    };
    function paintCase(t) {
      const node = (cls, text, tag = 'div') => {
        const d = doc.createElement(tag);
        d.className = cls;
        if (text) d.textContent = text;
        return d;
      };
      const all = t.shelves.flatMap((s) => s.tags);
      const top = Math.max(...all.map((x) => x.score));
      const first = page.say;
      const books = [];
      const pick = (b, x, inner) => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        for (const o of books) o.setAttribute('aria-pressed', String(o === b && on));
        if (on) say(inner ? 'think' : 'curious', '「' + x.tag + '」呀，', why(x, inner));
        else say(...first);
      };
      const book = (cls, x, inner) => {
        const b = node(cls, '', 'button');
        b.type = 'button';
        b.setAttribute('aria-pressed','false');
        b.setAttribute('aria-label',x.tag);
        b.append(node('br-spinename', clip(x.tag, 5), 'span'));
        b.onclick = () => pick(b, x, inner);
        books.push(b);
        return b;
      };
      const kids = [];
      const head = node('br-casehead');
      head.append(node('br-kicker','小兔眼里的你'),node('br-casetip','越高越合你胃口 · 点一本问问'));
      kids.push(head);
      // 最矮的一本也放得下最长的名字；再往上才是分数，所以高矮的顺序一定跟分数一样
      const len = Math.max(...all.map((x) => [...clip(x.tag, 5)].length));
      for (const s of t.shelves) {
        const row = node('br-spines');
        row.style.setProperty('--len', String(len));
        for (const x of s.tags) {
          const b = book('br-spine', x);
          b.style.setProperty('--v', Math.max(0, Math.min(1, x.score / top)).toFixed(3));
          row.append(b);
        }
        const wrap = node('br-shelfrow');
        wrap.append(node('br-shelfname', s.name),row);
        kids.push(wrap);
      }
      if (t.inner.length) {
        const row = node('br-inside');
        row.append(node('br-shelfname','放在最里面','span'),...t.inner.map((x) => book('br-inbook', x, true)));
        kids.push(row);
      }
      get('case').replaceChildren(...kids);
    }
    // 小兔的手记：她说过好不好玩的，和一起做过的小事
    function diary() {
      const said = {
        good:(n) => '你说' + n + '好玩，这一类我多往外摆了。', ok:(n) => n + '你说还不赖，我往外挪了一点。',
        meh:(n, t) => t ? n + '你说一般般，是' + t + '的缘故。' : n + '你说差点意思，我往里放了一点。',
        bad:(n, t) => t ? '你说' + n + '不好玩，因为不喜欢' + t + '，我记下了。' : '你说' + n + '不好玩，我把它收进最里面了。',
      };
      const learnt = (B?.said?.() || []).filter((x) => said[x.ans]).slice(0, 2).map((x) => said[x.ans](bookMark(x.name), quoteTags(x.tags)));
      const notes = [...learnt,m.mark && '你送了我一枚' + marks.get(m.mark) + '书签。',m.letter && '你拆开了我写的第一封信。',m.story && '我们并排坐着，一起翻开过一本书。'].filter(Boolean);
      panel({id:'diary',say:['pat','关于你，','我记得这些小事。'],
        paper:['小兔的手记',notes.length ? notes.join('\n') : '今天，有人特地来找我。\n明天去买坐垫，挑两个一样软的。'],
        action:m.mark ? ['看看那枚书签',reveal] : ['送她一枚书签',choose],
        next:B?.taste ? ['回书架',about] : null});
    }
    // ---------- 私人书房：念一句悬念，翻开封面才知道是哪张卡 ----------
    const shelfName = (k) => '私人书房　' + ((B?.modes || []).find(([x]) => x === k)?.[1] || '');
    // 一组小按钮（书架、来信间隔）：{ label, items: [[k, 字]], on, pick }
    function paintChips(c) {
      const kids = c.items.map(([k, label]) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'br-shelf';
        b.dataset.on = c.on === k ? 'yes' : 'no';
        b.textContent = label;
        b.onclick = () => c.pick(k);
        return b;
      });
      if (c.label) {
        const cap = doc.createElement('div');
        cap.className = 'br-chipcap';
        cap.textContent = c.label;
        kids.unshift(cap);
      }
      get('shelves').replaceChildren(...kids);
    }
    function nextBook(mode) {
      cur = B.next(mode);
      if (cur) readBook();
      else book();
    }
    function book() {
      if (!B) {
        panel({id:'bookempty',say:['think','书架还没搬过来。','等我收拾好再请你来。']});
        return;
      }
      if (!B.count()) {
        panel({id:'bookempty',say:['think','书架还空着呢。','先去底栏「整理 → 写简介和悬念」，让我给卡写几句吧。']});
        return;
      }
      nextBook();
    }
    function readBook() {
      panel({id:'book',chips:{ items: B.modes, on: cur.mode, pick: nextBook },say:['think','小兔今天整理书架，','翻到了些有意思的事……'],
        paper:[shelfName(cur.mode),cur.tease],
        action:['看看是哪张卡',openCover],
        next:['换一个故事',() => nextBook()]});
    }
    function openCover() {
      remember({story:true});
      panel({id:'cover',say:cur.rank === 'back' ? ['surprise','是这本呀。','它在书架最里面，我差点忘了它。'] : ['giggle','是这本！','我就猜你会想听。'],
        paper:[shelfName(cur.mode),cur.sum || cur.tease],cover:cur,
        action:['去见他',() => {
          Promise.resolve(B.take(cur)).catch((e) => say('pout','哎呀，门没推开。',String(e?.message || e || '')));
        }],
        next:['换一个故事',() => nextBook()]});
    }
    // ---------- 下次进门：挑走的那本飘在小兔两边，问玩得怎么样 ----------
    const ANSWERS = {
      good: { front: [['giggle','我就知道你喜欢！','这一类，我以后多往外摆。'],['giggle','嘿嘿，猜中啦！','你的口味我可熟了。']],
        back: [['surprise','早知道你喜欢这本，','我就把它靠外放啦～'],['surprise','原来你喜欢这种！','我这就把它挪到最外面。']] },
      ok: { front: [['pat','嘿嘿，没挑错吧～','下次还给你找这样的。'],['giggle','我就说嘛，','这一类不会出错。']],
        back: [['curious','看来得把它','往外挪一挪了。'],['surprise','咦，还不错呀？','那我把它往前放放。']] },
      meh: { front: [['think','那就是它没写好。','我往里放一点，下次挑本好的。'],['pat','我就说嘛，','你还是爱看这一类的。']],
        back: [['think','嗯，','那我把它往里放一点。'],['curious','那就先放着，','哪天想起来再翻。']] },
      bad: { front: [['pout','那就是这本没写好！','我记住它了。'],['pout','哼，','这本辜负了这一类，我把它挪开。']],
        back: [['comfort','我就说嘛……','那我把它放回最里面。'],['comfort','辛苦你啦，','这本我收回最里面去。']] },
      not: { any: [['hello','那等你玩了','再告诉我～'],['pat','不急不急，','玩完了再来找我。']] },
    };
    // 一般般、不好玩：多问一句，是不喜欢这几样，还是这张卡差点意思。卡的标签变成气泡，和卡一起飘着，能点好几个
    let follow = null; // { av, name, thumb, ans, rank, tags: [{ n, score }], on: Set }
    const ASK_WHY = {
      meh: { front: ['think','咦，哪里不对劲？'], back: ['think','嗯……'] },
      bad: { front: ['pout','怎么会！'], back: ['comfort','我就说嘛……'] },
    };
    const askWhy = () => [...ASK_WHY[follow.ans][follow.rank], '是不喜欢' + (follow.tags.length > 1 ? '这几样' : '这个') + '，还是这张卡差点意思？'];
    const quoteTags = (list) => (list?.length > 3 ? list.slice(0, 3).map((x) => '「' + x + '」').join('') + '这几样' : (list || []).map((x) => '「' + x + '」').join(''));
    function paintWhy() {
      const kids = follow.tags.map((x) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.textContent = x.n;
        const on = follow.on.has(x.n);
        b.dataset.on = on ? 'yes' : 'no';
        b.setAttribute('aria-pressed', String(on));
        b.onclick = () => {
          if (follow.on.has(x.n)) follow.on.delete(x.n);
          else follow.on.add(x.n);
          b.dataset.on = follow.on.has(x.n) ? 'yes' : 'no';
          b.setAttribute('aria-pressed', String(follow.on.has(x.n)));
          label();
        };
        return b;
      });
      const line = doc.createElement('i');
      const done = doc.createElement('button');
      done.type = 'button';
      done.className = 'br-askdone';
      const label = () => {
        done.textContent = follow.on.size ? '不喜欢' + (follow.on.size > 1 ? '这几样' : '这个') : '是这张卡差点意思';
        done.dataset.ready = follow.on.size ? 'yes' : 'no';
      };
      label();
      done.onclick = answerWhy;
      get('asktags').replaceChildren(...kids, line, done);
    }
    function answerWhy() {
      const f = follow;
      follow = null;
      const picked = f.tags.filter((x) => f.on.has(x.n));
      const names = picked.map((x) => x.n);
      B.reason(f.av, f.ans, names);
      const loved = picked.find((x) => x.score > 0.8);
      const pool = !names.length ? ANSWERS[f.ans][f.rank] :
        loved ? [['surprise','咦，「' + loved.n + '」？','你以前明明很爱看的……好，我记下了。']] :
        f.ans === 'bad' ? [['comfort','记住啦，',quoteTags(names) + '以后我少往外摆。'],['pat','好，',quoteTags(names) + (names.length > 1 ? '我都往里收一收。' : '我往里收一收。')]] :
        [['pat','这样呀，',quoteTags(names) + '我先往里放一点。']];
      paintAsk();
      say(...pool[Math.floor(Math.random() * pool.length)]);
      fit();
    }
    function paintAsk() {
      const asking = page?.id === 'home' && B ? B.taken() : null;
      if (asking) follow = null; // 又挑了新的一本：上一本没答完就算了
      const t = asking || (page?.id === 'home' ? follow : null);
      show('askimg',!!t);
      show('askname',!!t);
      show('answers',!!asking);
      show('asktags',!!t && !asking);
      if (t && !asking) paintWhy();
      if (t) {
        get('askimg').src = t.thumb;
        put('askname',bookMark(t.name) + '');
      }
    }
    function answer(a) {
      const t = B?.taken();
      const rank = B?.answer(a);
      if (!rank) return paintAsk();
      const tags = ASK_WHY[a] && t ? B.tagsOf(t.av) : [];
      if (tags.length) {
        follow = { ...t, ans: a, rank, tags, on: new Set() };
        paintAsk();
        say(...askWhy());
        fit();
        return;
      }
      if (ASK_WHY[a] && t) B.reason(t.av, a, []); // 没贴标签的卡：只能是这张卡的事
      const pool = ANSWERS[a][a === 'not' ? 'any' : rank];
      const row = pool[Math.floor(Math.random() * pool.length)];
      paintAsk();
      say(...row);
      fit();
    }
    for (const bt of box.querySelectorAll('.br-answers button[data-a]')) bt.onclick = () => answer(bt.dataset.a);
    // ---------- 信箱：久别的角色写来的信（还有小兔自己写的那封） ----------
    const dateText = (t) => { const d = new Date(t); return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日'; };
    function mailBits() {
      const n = LT ? LT.unread() : 0;
      const all = LT ? LT.list().length : 0;
      put('unread',LT?.busy() ? '信差在路上…' : n ? n + ' 封新来信' : all ? '收着 ' + (all + 1) + ' 封信' : m.letter ? '小兔的信' : '1 封新来信');
      get('mail').dataset.dot = n || !m.letter ? 'yes' : 'no';
    }
    const letterRow = (x, i, back) => row(i,(x.read ? '' : '● ') + bookMark(x.name) + '寄来的信',[x.title,dateText(x.at)].filter(Boolean).join(' · '),() => letter(x, back));
    // 信箱：只放最新的三封（小兔那封没拆的话也在），其余的都在「历史来信」里
    function mail() {
      const list = LT ? LT.list() : [];
      const rows = list.slice(0, 3).map((x, i) => letterRow(x, i, mail));
      if (!m.letter) rows.push(row(rows.length,'● 小兔的信','寄信人是我',bunnyMail));
      get('list').replaceChildren(...rows);
      const total = list.length + 1;
      const more = list.length > 3 || m.letter;
      const n = list.filter((x) => !x.read).length;
      const err = LT?.err();
      const say2 = LT?.busy() ? ['mail','信差在路上……','写好了我马上拿给你。'] :
        n ? ['mail','有你的信！','我替你收着呢。'] :
        !LT?.ready() ? ['think','还没有人来信。','先在 ⚙ 设置里填好副 API，他们才寄得出信。'] :
        err === 'none' ? ['think','最近还没有人来信。','满 20 楼、两周没回去的故事，那边的人才会写信来。'] :
        err ? ['pout','信差路上出了点岔子。',String(err).slice(0, 60)] :
        list.length ? ['pat','信都替你收着呢。','想再看哪一封？'] : ['think','还没有人来信。','很久没见的人，过几天也许会写信来。'];
      panel({id:'mailbox',say:say2,
        head:more ? ['最近的信',['历史来信 ' + total + ' 封 ›',mailHistory]] : null,
        chips:LT ? { label:'多久来一封信', items:LT.every, on:LT.getEvery(), pick:(d) => { LT.setEvery(d); mail(); } } : null,
        action:LT?.ready() && !LT.busy() ? ['催一封信',() => { LT.write(); mail(); }] : null,
        next:LT && live.letterPreset ? ['写信的设定',live.letterPreset] : null});
    }
    // 历史来信：收着的全部（最多 40 封，再早的会被挤掉）
    function mailHistory() {
      const list = LT ? LT.list() : [];
      const rows = list.map((x, i) => letterRow(x, i, mailHistory));
      rows.push(row(rows.length,(m.letter ? '' : '● ') + '小兔的信','寄信人是我',bunnyMail));
      get('list').replaceChildren(...rows);
      panel({id:'mailhist',say:['pat','这些都是寄给你的。','一封都没丢。'],
        head:['全部 ' + (list.length + 1) + ' 封，最多留 40 封',null],
        next:['回信箱',mail]});
    }
    // 信尾：这封信来自哪个存档，样子和卡片档案里的存档一样，点一下回到那条存档
    const lastText = (t) => { const d = Math.floor((Date.now() - t) / 864e5); return d < 1 ? '今天' : d === 1 ? '昨天' : d + ' 天前'; };
    function paintFrom(f) {
      const box2 = get('from');
      if (!f || typeof f === 'string') {
        box2.dataset.card = 'no';
        box2.onclick = null;
        box2.textContent = f || '';
        return;
      }
      box2.dataset.card = 'yes';
      box2.onclick = f.go;
      const line = (cls, text) => {
        const d = doc.createElement('div');
        d.className = cls;
        d.textContent = text;
        return d;
      };
      box2.replaceChildren(...[line('br-fromkick','这封信来自'),line('br-fromtitle',f.title),f.sub ? line('br-fromsub',f.sub) : null,f.snip ? line('br-fromsnip','停在：' + f.snip) : null].filter(Boolean));
    }
    let reading = null;
    function letter(x, back = mail) {
      const first = !x.read;
      LT.read(x.id);
      reading = x;
      const go = () => Promise.resolve(LT.enter(x)).catch((e) => say('pout','哎呀，门没推开。',String(e?.message || e || '')));
      const from = { title:bookMark(x.name) + '　' + x.save, sub:x.n ? x.n + ' 楼 · ' + lastText(x.last) : '', snip:'', go };
      LT.saveOf?.(x).then((info) => {
        if (reading !== x || page?.id !== 'letter') return;
        paintFrom(info ? { title:bookMark(x.name) + '　' + info.title, sub:info.n + ' 楼 · ' + lastText(info.last) + (info.cur ? ' · 正在聊' : ''), snip:info.snip, go } : { title:from.title, sub:'这个存档找不到了', snip:'', go:null });
        fit();
      }, () => {});
      panel({id:'letter',say:first ? ['giggle','你慢慢看。','我先往旁边挪一挪。'] : ['pat','又在看这封呀。','那边也一定很想你。'],
        paper:[bookMark(x.name) + '寄来　' + dateText(x.at),x.body + (x.ps ? '\n\n附：' + x.ps : ''),x.sign ? '—— ' + x.sign : ''],
        from,
        action:['去见他',go],
        next:[back === mailHistory ? '回历史来信' : '回信箱',back],
        mute:['不想再收到这条线的信',() => {
          LT.mute(x);
          show('mute',false);
          say('pat','好，','这条线的信我替你挡下来。');
        }]});
    }
    function bunnyMail() {
      panel({id:'mail',say:['mail',m.letter ? '给你的那封信。' : '有一封信。','寄信人是我。'],
        action:[m.letter ? '再读一遍' : '拆开看看',() => {
          remember({letter:true});
          panel({id:'letter0',say:['giggle','你慢慢看。','我先往旁边挪一挪。'],
            paper:['给你','今天去买凳子，店家问我要几张。\n我量了量咱俩的宽度，要了张长的。','小兔'],from:'这封信来自小兔',action:['收好',mail]});
        }],
        next:['回信箱',mail]});
    }
    // 故事夹的一行：标题 + 一行小字
    function row(i, title, sub, action) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'br-row' + (i ? '' : ' br-one');
      b.innerHTML = '<span class="br-rowtext"><span class="br-rowtitle"></span><span class="br-rowsub"></span></span><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d=\'m9 5.5 6.5 6.5L9 18.5\'/></svg>';
      b.querySelector('.br-rowtitle').textContent = title;
      const small = b.querySelector('.br-rowsub');
      if (sub) small.textContent = sub; else small.remove();
      b.onclick = action;
      return b;
    }
    function stories() {
      const list = get('list');
      const R = mine();
      if (R) {
        list.replaceChildren(...R.map((s,i) => row(i,bookMark(s.name) + '　' + s.title,stopAt(s, 30) + ' · ' + (s.going ? '进行中 · ' : '') + away(s),() => story(i))));
        panel({id:'stories',say:['curious','想回到哪一页？',(R.length > 1 ? '这 ' + R.length + ' 个都' : '这个') + '停在半路，我替你夹好了。']});
      } else if (loading) {
        list.replaceChildren();
        panel({id:'stories',say:['think','等等，','我在翻你的存档。']});
      } else {
        list.replaceChildren();
        panel({id:'stories',say:['think','还没有停在半路的故事。','贴了「进行中」的，或者满 30 楼又放了一周的，会自己来这里。']});
      }
    }
    // 一个真的未完的故事：停在哪、多久没回去，点「去见他」切进那个存档
    function story(i) {
      const s = mine()?.[i];
      if (!s) { stories(); return; }
      const text = [s.note, s.snip && quote(balance(s.snip))].filter(Boolean).join('\n\n') || '这一段还没写进度，\n最后一句也读不出来。';
      panel({id:'story',say:['curious',s.going ? '这个你说过还没完。' : '上回就停在这里。',s.going ? away(s) + '。' : already(s) + '。'],
        paper:[bookMark(s.name) + '　' + s.title,text,s.n + ' 楼'],
        action:['去见他',() => {
          Promise.resolve(live?.enter?.(s)).catch((e) => say('pout','哎呀，门没推开。',String(e?.message || e || '')));
        }],
        next:['换个故事',stories]});
    }
    function hush(step) {
      const lines = [
        ['comfort','灯关好啦。','要不要到毯子里来？'],
        ['smile','嗯，就这样。','这半边毯子归你。'],
        ['sleep','晚安。','小兔睡着了。']
      ];
      panel({id:'quiet',step,say:lines[step],action:step === 2 ? null :
        [step ? '掖好被角' : '往她身边挪一挪',() => hush(step+1)]});
    }
    function back() {
      if (page.id === 'quiet') {
        if (beforeRest.id === 'home') home(); else panel(beforeRest);
      } else if (page.id === 'diary' && B?.taste) about();
      else if (page.id !== 'home') home();
      else return false;
      return true;
    }
    function touch(kind) {
      if (page.id === 'quiet') { if (page.step < 2) hush(page.step+1); return; }
      const stage = [m.mark,m.story,m.letter].filter(Boolean).length;
      const pool = replies[kind][stage === 3 ? 2 : stage ? 1 : 0].filter(item => item[2] !== lastLine);
      const row = pool[Math.floor(Math.random()*pool.length)];
      lastLine = row[2];
      say(...row);
    }
    on('ear',() => touch('ear')); on('pat',() => touch('pat'));
    on('lamp',() => { beforeRest = page; hush(0); });
    on('close',() => (page.id === 'quiet' ? back() : home())); on('gift',reveal);
    for (const id of marks.keys()) on(id,() => give(id));
    on('swap',() => { paintNote(true); fit(); });
    on('book',book); on('mail',mail);
    if (LT) {
      LT.onChange(() => {
        if (!box.isConnected || !page) return;
        if (page.id === 'home') {
          mailBits();
          if (!LT.busy() && LT.unread() && !B?.taken() && !follow) say('mail','信送到啦！','是很久没见的人寄来的。');
          fit();
        } else if (page.id === 'mailbox') mail();
        else if (page.id === 'mailhist') mailHistory();
      });
    } on('stories',stories); on('about',about);
    live?.bindNote?.((n) => {
      note = n;
      if (page?.id !== 'home') return;
      paintNote(false);
      fit();
    });
    home();
    if (live?.start === 'note') openNote();
    else if (live?.start === 'mail') mail();
    if (LT?.due()) LT.write();
    return back;
  }
  return { mount };
})();

// start：从「今天」点小纸条、点来信进来的，直接翻到那一页
function showBunnyRoom(pane, start = '') {
  pane.replaceChildren();
  let back;
  wbHeader(pane, '小兔的空间', () => back?.());
  const backBtn = pane.querySelector('.xfw-head > .menu_button');
  const box = el('div', { className:'xfw-bunroom' });
  pane.append(box);
  const stay = () => showTab('house');
  back = BunnyNook.mount(box, null, {
    start, note: Hub.note, bindNote: (fn) => { Hub.roomNote = fn; },
    onNote: (n) => { Hub.note = n; if (Hub.noteP?.isConnected) Hub.noteP.textContent = n.t; }, onPage: (id) => { if (backBtn) backBtn.style.setProperty('display', id === 'home' ? 'none' : 'inline-flex', 'important'); paintMail(); },
    stories: Cards.unfinishedSaves?.(3), enter: (s) => Cards.enterSave(s), book: Cards.book || null, letters: Cards.letters || null,
    letterPreset: Cards.letters ? () => Cards.letters.preset(pane, () => showBunnyRoom(pane)) : null,
    notes: Cards.notes || null, companion: (o) => Comp.open?.({ ...o, back: stay }),
    profile: (av) => jumpCard(av, stay),
  });
}
const goBunny = (start) => {
  if (!overlay) return;
  selectTab('house');
  Hub.mounted.house = true;
  Hub.jumped.house = false;
  return renderSafe('house', Hub.panes.house, (pane) => showBunnyRoom(pane, start));
};

// ==========================================================
//  今天：接着聊 · 小兔的纸条 · 三个小格 · 最近的存档
// ==========================================================
let nowSaves = null; // 上次读到的最近存档：再回到这一页先用它画，读到新的再换
let nowOpen = false; // 「正在用什么」那几行展开着没有
const lineRow = (k, v, onClick, right) => el('div', { className: 'xfw-line', onclick: onClick }, [
  k ? el('span', { className: 'xfw-linek', textContent: k }) : null,
  el('span', { className: 'xfw-linev', textContent: v }),
  el('span', { className: 'xfw-liner', textContent: right || '›' }),
]);
async function showNow(pane) {
  pane.innerHTML = '';
  wbHeader(pane, '今天');
  const box = el('div', { className: 'xfw-now xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0 10px' } });
  pane.append(box);
  const back = () => showTab('now');
  const c = ctx();
  const cards = Cards.cardList?.() || [];
  const curAv = c.groupId ? null : Cards.currentCardAvatar?.();
  const curId = String(c.getCurrentChatId?.() || '');
  const cardOf = (av) => cards.find((x) => x.avatar === av);
  const alive = () => pane.isConnected && box.isConnected;

  // ---------- 接着聊：正在聊的这条；没打开聊天就是最近的一条 ----------
  const cont = el('div', { className: 'xfw-cont' });
  const saveBox = el('div', { className: 'xfw-lines' });
  box.append(cont);
  const using = el('span', { textContent: '正在用什么' });
  const arrow = el('span', { textContent: nowOpen ? '▴' : '▾', style: { opacity: '0.6', flexShrink: '0' } });
  const more = el('div', { className: 'xfw-contmore', style: { display: nowOpen ? 'block' : 'none' } });
  const side = el('div', { className: 'xfw-side', onclick: () => { nowOpen = !nowOpen; more.style.display = nowOpen ? 'block' : 'none'; arrow.textContent = nowOpen ? '▴' : '▾'; } }, [using, arrow]);
  side.setAttribute('role', 'button');
  let contKey = '';
  const paintCont = async (list) => {
    const s = curAv ? (list || []).find((x) => x.av === curAv && x.id === curId) || { av: curAv, id: curId, n: (c.chat || []).length, last: Date.now(), live: true } : (list || [])[0];
    const key = s ? `${s.av}/${s.id}/${s.n}/${s.live ? 1 : 0}` : list ? 'none' : 'wait';
    if (key === contKey) return;
    contKey = key;
    cont.innerHTML = '';
    if (c.groupId) {
      cont.append(muted('现在是群聊', { padding: '2px 0' }));
      cont.append(el('div', { className: 'xfw-contbtns' }, [el('div', { className: 'xfw-main', textContent: '回到群聊', onclick: closePanel })]));
      return;
    }
    if (!s) {
      cont.append(bunSay(list ? '还没开始聊呢，去「挑卡」看看今天想见谁吧' : '小兔在翻存档…', { padding: '6px 0', opacity: '0.75' }));
      if (list) cont.append(side, more);
      return;
    }
    const card = cardOf(s.av);
    const snip = el('div', { className: 'xfw-contsnip' });
    cont.append(
      el('div', { className: 'xfw-conttop', onclick: () => jumpCard(s.av, back) }, [
        Covers.node(s.av, card?.name, Cards.thumbUrl('avatar', s.av), { width: '84px' }),
        el('div', { className: 'xfw-conttext' }, [
          el('div', { className: 'xfw-quiet', textContent: curAv ? '正在聊' : '上次聊到' }),
          el('div', { className: 'xfw-contname', textContent: card?.name || '' }),
          el('div', { className: 'xfw-quiet', textContent: [s.live && !s.mes ? '' : Cards.saveTitle(s), s.n ? `${s.n} 楼` : '', Cards.ago(s.last)].filter(Boolean).join(' · ') }),
          snip,
        ]),
      ]),
      el('div', { className: 'xfw-contbtns' }, [
        el('div', {
          className: 'xfw-main', textContent: curAv ? '接着聊' : '回去找他',
          onclick: () => (curAv ? closePanel() : Cards.enterSave(s).catch((e) => toast('error', errText(e)))),
        }),
        side,
      ]),
      more,
    );
    // 停在哪一句：正在聊的直接读聊天，别的去读存档
    let t = '';
    try {
      if (curAv) {
        const tail = (c.chat || []).filter((m) => m && !m.is_system && typeof m.mes === 'string').slice(-6).reverse();
        for (const m of [...tail.filter((x) => !x.is_user), ...tail.filter((x) => x.is_user)]) if ((t = Cards.snipOf(m.mes))) break;
      } else t = await Cards.snipFor(s);
    } catch (e) { /* 读不出来就不写 */ }
    if (t) snip.textContent = t;
  };

  // ---------- 小兔的纸条：点开走进小兔的空间，看的还是这一张 ----------
  if (!Hub.note) {
    try {
      Hub.note = Cards.notes?.pick([]) || null;
    } catch (e) {
      console.warn('[工作台] 小纸条', e);
    }
  }
  if (Hub.note) {
    const p = Hub.noteP = el('p', { textContent: Hub.note.t });
    box.append(el('div', { className: 'xfw-notecard', onclick: () => goBunny('note') }, [
      el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px' } }, [
        el('span', { className: 'xfw-quiet', textContent: '小兔的纸条' }),
        linkText('换一张', () => {
          Hub.note = Cards.notes.pick([]) || Hub.note;
          p.textContent = Hub.note.t;
          Hub.roomNote?.(Hub.note);
        }),
      ]), p, bunFace('curious'),
    ]));
  }

  // ---------- 三个小格：来信 · 刚点亮 · 连着来了 ----------
  const mini = (label, value, onClick, hot) => {
    const v = el('b', { textContent: value });
    const m = el('div', { className: 'xfw-mini' + (hot ? ' hot' : ''), onclick: () => onClick() }, [el('div', { className: 'xfw-quiet', textContent: label }), v]);
    m.setAttribute('role', 'button');
    return { m, v };
  };
  const L = Cards.letters;
  const unread = L?.unread() || 0;
  const lettersN = L?.list().length || 0;
  const mail = mini(unread ? '新来信' : '信箱', unread ? `${unread} 封` : lettersN ? `${lettersN} 封` : '去看看', () => goBunny('mail'), unread > 0);
  let achId = null;
  const lit = mini('刚点亮', '…', () => Comp.open(achId ? { view: 'ach', ach: achId, back } : { view: 'ach', back }));
  const streak = mini('连着来了', '…', () => Comp.open({ view: 'report', back }));
  box.append(el('div', { className: 'xfw-trio' }, [mail.m, lit.m, streak.m]));
  Comp.brief((b) => {
    if (!alive()) return false;
    achId = b.ach?.id ?? null;
    lit.v.textContent = b.ach ? b.ach.name : '还没有';
    streak.v.textContent = b.streak == null ? '正在算' : b.streak ? `${b.streak} 天` : '今天还没聊';
    return true;
  });

  // ---------- 最近的存档：点名字看档案，点「切入」直接进去 ----------
  const paintSaves = (list) => {
    saveBox.innerHTML = '';
    if (!list) return saveBox.append(bunSay('小兔在翻存档…', { padding: '4px 2px', opacity: '0.6' }));
    const rest = list.filter((s) => (curAv ? !(s.av === curAv && s.id === curId) : s !== list[0])).slice(0, 4);
    if (!rest.length) return saveBox.append(asEmpty(bunSay('这里还空空的，去聊几句就有啦', { padding: '4px 2px', opacity: '0.7' })));
    for (const s of rest) {
      const ch = cardOf(s.av);
      saveBox.append(el('div', { className: 'xfw-line', onclick: () => jumpCard(s.av, back), style: { padding: '9px 0' } }, [
        Covers.node(s.av, ch?.name, Cards.thumbUrl('avatar', s.av), { width: '36px', borderRadius: '6px' }),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { className: 'xfw-linev', textContent: ch?.name || '', style: { fontWeight: '600' } }),
          el('div', { className: 'xfw-quiet', textContent: `${Cards.saveTitle(s)} · ${s.n} 楼 · ${Cards.ago(s.last)}`, style: { marginTop: '3px' } }),
        ]),
        el('span', { className: 'xfw-linego', textContent: '切入', onclick: (ev) => { ev.stopPropagation(); Cards.enterSave(s).catch((e) => toast('error', errText(e))); } }),
      ]));
    }
  };
  box.append(block('最近的存档', [saveBox], linkText('全部 ›', () => jumpTo('cards', (p, b) => Cards.saves(p, b), back)), 'saves'));
  paintCont(nowSaves);
  paintSaves(nowSaves);
  (async () => {
    let list = [];
    try {
      list = (await Cards.recentSaves?.(6)) || [];
    } catch (e) { /* 读不到就显示空 */ }
    nowSaves = list;
    if (!alive()) return;
    paintCont(list);
    paintSaves(list);
  })();

  // ---------- 正在用什么：人设、世界书、预设、美化，一行一个 ----------
  let pAv = null;
  try {
    pAv = await Personas.currentAvatar?.();
  } catch (e) { /* 读不到就当没有 */ }
  const p = (Personas.personaList?.() || []).find((x) => x.avatar === pAv);
  const locked = p && Personas.lockedAvatar?.() === p.avatar;
  const books = await activeBooks();
  if (!alive()) return;
  using.textContent = [p?.name, books.length ? `${books.length} 本世界书` : ''].filter(Boolean).join(' · ') || '正在用什么';
  const preset = nowModelPreset().preset;
  const look = Looks.currentName?.() || '';
  more.append(
    lineRow('人设', p ? (p.title ? `${p.name} · ${p.title}` : p.name) : '还没选', () => showTab('personas', { fresh: true, from: 'now' }), locked ? '已锁定 ›' : '换 ›'),
    ...books.slice(0, 8).map((b, i) => lineRow(i ? ' ' : '世界书', b.name, () => jumpBook(b.name, back), b.roles[0] + ' ›')),
    books.length ? '' : lineRow('世界书', '现在没有生效的', () => showTab('books', { fresh: true, from: 'now' })),
    lineRow('预设', preset || '读不到', () => showTab('presets', { fresh: true, from: 'now' }), curAv && Bind.get(curAv)?.preset === preset ? '这张卡绑的 ›' : '›'),
    lineRow('美化', look || '酒馆默认样子', () => showTab('looks', { fresh: true, from: 'now' })),
  );
}

// ==========================================================
//  整理：管东西的页都在这里，加上几件「等你有空」的事
// ==========================================================
const tidyUi = { q: '' };
async function showTidy(pane) {
  pane.innerHTML = '';
  wbHeader(pane, '整理');
  const box = el('div', { className: 'xfw-tidy xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0 10px' } });
  const search = el('input', { className: 'text_pole', type: 'search', placeholder: '搜卡、人设、世界书、预设、美化', value: tidyUi.q });
  const body = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '18px' } });
  box.append(el('div', { className: 'xfw-find', style: { flex: 'none', marginRight: '0' } }, [ico('search'), search]), body);
  pane.append(box);
  const back = () => showTab('tidy');
  const cards = Cards.cardList?.() || [];
  const personas = Personas.personaList?.() || [];
  const presetNames = () => {
    try {
      const m = ctx().getPresetManager?.('openai');
      return (m?.getAllPresets?.() || Object.keys(m?.getPresetList?.().preset_names || {})).map(String);
    } catch (e) {
      return [];
    }
  };
  const presets = presetNames();
  let books = [];
  let looks = [];
  const nums = {};
  const tile = (k, icon, label, n, fn) => {
    nums[k] = el('small', { textContent: n ? String(n) : '' });
    const t = el('div', { className: 'xfw-tile', onclick: fn }, [ico(icon), el('span', { className: 'xfw-tabimg' }), el('div', {}, [el('b', { textContent: label }), nums[k]])]);
    t.dataset.k = k;
    t.setAttribute('role', 'button');
    return t;
  };
  const sub = (k) => () => showTab(k, { from: 'tidy' });
  const home = () => {
    body.innerHTML = '';
    const todo = Cards.todo?.() || { write: 0, tags: 0 };
    const sorter = (tab) => () => jumpTo('cards', (p, b) => Cards.sorter(p, tab, b), back);
    body.append(
      el('div', { className: 'xfw-tiles' }, [
        tile('cards', 'card', '角色卡', cards.length, sorter('')),
        tile('personas', 'user', '人设', personas.length, sub('personas')),
        tile('books', 'book', '世界书', books.length, sub('books')),
        tile('presets', 'slide', '预设', presets.length, sub('presets')),
        tile('looks', 'brush', '美化', looks.length, sub('looks')),
        tile('saves', 'clock', '存档', 0, () => jumpTo('cards', (p, b) => Cards.saves(p, b), back)),
      ]),
      block('等你有空', [el('div', { className: 'xfw-lines' }, [
        lineRow('', '写简介和悬念', sorter('write'), todo.write ? `还有 ${todo.write} 张 ›` : '都写好啦 ›'),
        lineRow('', '小兔分类', sorter('ai'), todo.tags ? `${todo.tags} 张没贴标签 ›` : '都贴好啦 ›'),
        lineRow('', '批量写玩后感', () => Comp.open({ view: 'journal', batch: true, back })),
        lineRow('', '找重复的卡', () => jumpTo('cards', (p, b) => Cards.dupes(p, b), back)),
      ])], null, 'todo'),
    );
  };
  const results = () => {
    const ws = tidyUi.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!ws.length) return home();
    body.innerHTML = '';
    const hit = (t) => ws.every((w) => String(t).toLowerCase().includes(w));
    const group = (label, rows) => {
      if (!rows.length) return;
      const lines = rows.slice(0, 8);
      if (rows.length > 8) lines.push(muted(`还有 ${rows.length - 8} 个，多打几个字试试`, { padding: '8px 0' }));
      body.append(block(label, [el('div', { className: 'xfw-lines' }, lines)]));
    };
    group('角色卡', cards.filter((x) => hit(x.name)).map((x) => lineRow('', x.name, () => jumpCard(x.avatar, back))));
    group('人设', personas.filter((x) => hit(`${x.name} ${x.title || ''}`)).map((x) => lineRow('', x.title ? `${x.name} · ${x.title}` : x.name, () => jumpPersona(x.avatar, back))));
    group('世界书', books.filter(hit).map((n) => lineRow('', n, () => jumpBook(n, back))));
    group('预设', presets.filter(hit).map((n) => lineRow('', n, sub('presets'))));
    group('美化', looks.filter(hit).map((n) => lineRow('', n, sub('looks'))));
    if (!body.childElementCount) body.append(asEmpty(bunSay('小兔没找到…换个词试试？', { padding: '4px 2px', opacity: '0.7' })));
  };
  search.addEventListener('input', () => { tidyUi.q = search.value; results(); });
  results();
  const [bk, lk] = await Promise.all([
    Promise.resolve(Cards.worldNames?.()).catch(() => []),
    Promise.resolve(Looks.loadLooks?.()).catch(() => []),
  ]);
  books = bk || [];
  looks = (lk || []).map((x) => x.name);
  if (!pane.isConnected || !box.isConnected) return;
  if (tidyUi.q.trim()) results();
  else {
    if (nums.books) nums.books.textContent = books.length || '';
    if (nums.looks) nums.looks.textContent = looks.length || '';
  }
}
MODS.now = showNow;
MODS.house = (pane) => showBunnyRoom(pane);
MODS.diary = (pane) => Comp.mount(pane, null, { view: 'journal' });
MODS.tidy = showTidy;
MODS.cards = (pane) => Cards.mount(pane);
MODS.personas = (pane) => Personas.mount(pane);
MODS.books = (pane) => Books.mount(pane);
MODS.presets = (pane) => Presets.mount(pane);
MODS.settings = (pane, back) => Looks.settings(pane, back);
MODS.looks = (pane) => Looks.mount(pane);

// ==========================================================
//  陪伴与成就：翻聊天记录算陪伴时长、连续天数、楼层，点亮成就
//  只读聊天记录，不改任何东西。每个聊天算好的摘要存在本机（IndexedDB），之后只重算有变化的聊天
// ==========================================================
const GAP = 30 * 60000; // 相邻两条消息不足 30 分钟，算同一段在聊
const DAY = 86400000;
const HOUR = 3600000;
const MIN_TS = Date.UTC(2015, 0, 1);
const RAR_NAME = ['', '普通', '稀有', '史诗', '传说'];
const RAR_COLOR = ['', '#8fb79a', '#6f9fd8', '#a47ad6', '#e0a93b'];

// ---------- 日期：按本机时区算「哪一天」「几点」 ----------
const TZ_FIXED = (() => {
  const y = new Date().getFullYear();
  const a = new Date(y, 0, 1).getTimezoneOffset();
  const b = new Date(y, 6, 1).getTimezoneOffset();
  return a === b ? a * 60000 : null; // 没有夏令时的地方（比如国内）直接用固定时差，快
})();
const tzOff = (t) => (TZ_FIXED ?? new Date(t).getTimezoneOffset() * 60000);
const dayNo = (t) => Math.floor((t - tzOff(t)) / DAY);
const hourOf = (t) => Math.floor((((t - tzOff(t)) % DAY) + DAY) % DAY / HOUR);
const dayStart = (d) => d * DAY + tzOff(d * DAY);
const dayDate = (d) => new Date(dayStart(d) + 12 * HOUR); // 那天中午，取年月日用
const dayOf = (y, m, d) => dayNo(new Date(y, m, d, 12).getTime());
const pad2 = (n) => String(n).padStart(2, '0');
const mdOf = (dt) => `${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;

// 聊天记录里的时间有好几种写法：ISO、毫秒数、「June 19, 2023 2:20pm」、「2024-7-12@01h31m37s」、「2024年7月12日 13:31」……
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const atLocal = (y, mo, d, h = 0, mi = 0, s = 0, ms = 0) => {
  const t = new Date(y, mo, d, h, mi, s, ms).getTime();
  return Number.isFinite(t) ? t : 0;
};
const unixMs = (n) => (!Number.isFinite(n) || n <= 0 ? 0 : n < 1e11 ? n * 1000 : n);
function to24(h, ap) {
  const a = String(ap || '').toLowerCase();
  if (/^p|下午|晚上|오후/.test(a) && h < 12) return h + 12;
  if (/中午/.test(a) && h < 11) return h + 12;
  if (/^a|上午|凌晨|早上|오전/.test(a) && h === 12) return 0;
  return h;
}
function parseTs(v) {
  if (v == null || v === '') return 0;
  if (v instanceof Date) return v.getTime() || 0;
  if (typeof v === 'number') return unixMs(v);
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return unixMs(Number(s));
  let m;
  if (/^\d{4}-\d{2}-\d{2}T\d/.test(s)) {
    const t = Date.parse(s);
    if (Number.isFinite(t)) return t;
  }
  if ((m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m\s*(\d{1,2})s(?:\s*(\d{1,3})ms)?/))) {
    return atLocal(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6], +(m[7] || 0));
  }
  if ((m = s.match(/([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?\s?m\.?)?/i))) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo != null) return atLocal(+m[3], mo, +m[2], to24(+m[4], m[7]), +m[5], +(m[6] || 0));
  }
  if ((m = s.match(/(\d{1,2})\s+([A-Za-z]{3,})\.?,?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?\s?m\.?)?/i))) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mo != null) return atLocal(+m[3], mo, +m[1], to24(+m[4], m[7]), +m[5], +(m[6] || 0));
  }
  if ((m = s.match(/(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日일号]?[^\d]*?(上午|下午|中午|晚上|凌晨|早上|오전|오후|AM|PM|am|pm)?\s*(\d{1,2})\s*[:：時时]\s*(\d{1,2})(?:\s*[:：分]\s*(\d{1,2}))?/))) {
    return atLocal(+m[1], m[2] - 1, +m[3], to24(+m[5], m[4]), +m[6], +(m[7] || 0));
  }
  if ((m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[\sT,]+(\d{1,2}):(\d{2})(?::(\d{2}))?/))) {
    return atLocal(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

// ---------- 节日（春节、元宵、七夕、中秋按官方日历；表外的年份用浏览器自带的农历） ----------
const LUNAR = {
  2022: ['02-01', '02-15', '08-04', '09-10'],
  2023: ['01-22', '02-05', '08-22', '09-29'],
  2024: ['02-10', '02-24', '08-10', '09-17'],
  2025: ['01-29', '02-12', '08-29', '10-06'],
  2026: ['02-17', '03-03', '08-19', '09-25'],
  2027: ['02-06', '02-20', '08-08', '09-15'],
  2028: ['01-26', '02-09', '08-26', '10-03'],
  2029: ['02-13', '02-27', '08-16', '09-22'],
  2030: ['02-03', '02-17', '08-05', '09-12'],
};
const LUNAR_KEYS = ['1-1', '1-15', '7-7', '8-15'];
let lunarFmt = null;
let lunarOk = null;
function lunarIntl(dt) {
  try {
    lunarFmt = lunarFmt || new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'numeric', day: 'numeric' });
    const parts = lunarFmt.formatToParts(dt);
    const mo = parts.find((p) => p.type === 'month')?.value || '';
    const d = parts.find((p) => p.type === 'day')?.value || '';
    if (/闰|bis|leap/i.test(mo)) return null;
    const a = parseInt(mo, 10);
    const b = parseInt(d, 10);
    return a && b ? `${a}-${b}` : null;
  } catch (e) {
    return null;
  }
}
function lunarKey(dt) {
  const tb = LUNAR[dt.getFullYear()];
  if (tb) {
    const i = tb.indexOf(mdOf(dt));
    return i >= 0 ? LUNAR_KEYS[i] : null;
  }
  if (lunarOk == null) lunarOk = lunarIntl(new Date(2026, 1, 17, 12)) === '1-1' && lunarIntl(new Date(2026, 8, 25, 12)) === '8-15';
  if (!lunarOk) return null;
  const k = lunarIntl(dt);
  return LUNAR_KEYS.includes(k) ? k : null;
}
const festMemo = new Map();
function festOf(d, bday) {
  const mk = d + '|' + bday;
  if (festMemo.has(mk)) return festMemo.get(mk);
  const dt = dayDate(d);
  const md = mdOf(dt);
  const out = [];
  if (md === '01-01') out.push('yuandan');
  if (md === '02-14') out.push('qingren');
  if (md === '12-25') out.push('shengdan');
  if (bday && md === bday) out.push('birthday');
  const lk = lunarKey(dt);
  if (lk === '1-1') out.push('chunjie');
  if (lk === '1-15') out.push('yuanxiao');
  if (lk === '7-7') out.push('qixi');
  if (lk === '8-15') out.push('zhongqiu');
  if (lunarKey(dayDate(d + 1)) === '1-1') out.push('chuxi');
  festMemo.set(mk, out);
  return out;
}

// ---------- 时间段的并集：几个聊天同时开着时，重叠的时间只算一次 ----------
function mergeSegs(list) {
  const a = list.map((x) => [x.s ?? x[0], x.e ?? x[1]]).sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const [s, e] of a) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) {
      if (e > last[1]) last[1] = e;
    } else out.push([s, e]);
  }
  return out;
}
const segSum = (u) => u.reduce((n, [s, e]) => n + (e - s), 0);
// 并集落在 [a, b) 里的总时长
function clip(u, a, b) {
  let lo = 0;
  let hi = u.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (u[mid][1] <= a) lo = mid + 1;
    else hi = mid;
  }
  let sum = 0;
  for (let i = lo; i < u.length && u[i][0] < b; i++) sum += Math.max(0, Math.min(b, u[i][1]) - Math.max(a, u[i][0]));
  return sum;
}
// 累计到 ms 那一刻是什么时候（没到返回 0）
function reachAt(u, ms) {
  let acc = 0;
  for (const [s, e] of u) {
    if (acc + (e - s) >= ms) return s + (ms - acc);
    acc += e - s;
  }
  return 0;
}

const Stats = (() => {
  const VER = 1;
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = P.indexedDB.open('xfw_stats', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('chats', { keyPath: 'k' });
      r.result.createObjectStore('meta');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => {
      dbp = null;
      rej(r.error || new Error('打不开本机统计库'));
    };
  }));
  const tx = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req ? req.result : undefined);
      t.onerror = () => rej(t.error || new Error('本机统计库读写失败'));
      t.onabort = () => rej(t.error || new Error('本机统计库读写失败（空间不够？）'));
    });
  };
  const quiet = (p) => p.catch((e) => console.warn('[工作台] 统计库', e));
  const putRec = (rec) => quiet(tx('chats', 'readwrite', (s) => s.put(rec)));
  const delRec = (k) => quiet(tx('chats', 'readwrite', (s) => s.delete(k)));

  let mem = null; // 每个聊天一条摘要：key = 卡/聊天文件名
  let meta = { chars: {}, last: 0 };
  let agg = null; // 汇总结果（有变化就清掉，下次用时再算）
  let loading = null;
  const st = { running: null, done: 0, total: 0, err: '' };
  const subs = new Set();
  const notify = () => {
    for (const f of [...subs]) {
      try {
        f(st);
      } catch (e) { /* 某个界面出错不影响别的 */ }
    }
  };
  function on(fn) {
    subs.add(fn);
    return () => subs.delete(fn);
  }
  function ready() {
    if (mem) return Promise.resolve();
    if (!loading) {
      loading = (async () => {
        try {
          const all = await tx('chats', 'readonly', (s) => s.getAll());
          mem = new Map((all || []).filter((r) => r && r.v === VER).map((r) => [r.k, r]));
          meta = { chars: {}, last: 0, ...((await tx('meta', 'readonly', (s) => s.get('meta'))) || {}) };
        } catch (e) {
          console.warn('[工作台] 本机统计库读不了，这次只在内存里算', e);
          mem = mem || new Map();
        }
      })();
    }
    return loading;
  }
  const saveMeta = () => quiet(tx('meta', 'readwrite', (s) => s.put(meta, 'meta')));

  // ---------- 把一个聊天的全部消息压成一条小摘要 ----------
  function textLen(s) {
    const x = String(s || '').replace(/\s+/g, '');
    let n = 0;
    for (const _ of x) n++;
    return n;
  }
  function personaKey(m) {
    const fa = String(m.force_avatar || '');
    const hit = fa && decodeURIComponent(fa).match(/([^/=&?]+\.(?:png|jpe?g|webp|gif|avif))/i);
    return hit ? 'a:' + hit[1] : 'n:' + String(m.name || '');
  }
  function summarize(arr, { av, nm, f }, sig) {
    const msgs = (Array.isArray(arr) ? arr : []).filter((m) => m && typeof m === 'object' && ('is_user' in m || 'mes' in m));
    const n = msgs.length;
    const t = new Array(n);
    let u = '';
    let swN = 0;
    let swT = 0;
    let ulMax = 0;
    let ul500 = 0;
    let ul2000 = 0;
    let ul500n = 0;
    let ul2000n = 0;
    let sw20 = 0;
    const per = {};
    const max = Date.now() + 2 * DAY;
    for (let i = 0; i < n; i++) {
      const m = msgs[i];
      let ts = parseTs(m.send_date) || parseTs(m.gen_finished) || parseTs(m.gen_started);
      if (ts && (ts < MIN_TS || ts > max)) ts = 0;
      t[i] = ts;
      const isU = !!m.is_user;
      u += isU ? '1' : '0';
      if (isU) {
        const len = textLen(m.mes);
        if (len > ulMax) ulMax = len;
        if (ts) {
          if (len >= 500) ul500n++;
          if (len >= 2000) ul2000n++;
          if (len >= 500 && (!ul500 || ts < ul500)) ul500 = ts;
          if (len >= 2000 && (!ul2000 || ts < ul2000)) ul2000 = ts;
          const pk = personaKey(m);
          if (!per[pk] || ts < per[pk]) per[pk] = ts;
        }
      } else if (Array.isArray(m.swipes) && m.swipes.length > 1) {
        const k = new Set(m.swipes.filter((x) => typeof x === 'string' && x.trim())).size - 1;
        if (k >= 20) sw20++;
        if (k > swN) {
          swN = k;
          swT = (k >= 20 ? parseTs(m.swipe_info?.[20]?.send_date) : 0) || ts;
        }
      }
    }
    return { k: av + '/' + f, v: VER, av, nm, f, sig, n, t, u, swN, swT, ulMax, ul500, ul2000, ul500n, ul2000n, sw20, per };
  }

  async function postJson(path, body) {
    const res = await P.fetch(apiUrl(path), { method: 'POST', headers: stHeaders(), body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    return res.json();
  }
  async function scanChar(ch, full) {
    const sig = `${ch.date_last_chat || 0}|${ch.chat_size || 0}`;
    const mine = [...mem.values()].filter((r) => r.av === ch.avatar);
    if (!full && meta.chars[ch.avatar] === sig && (sig !== '0|0' || !mine.length)) {
      for (const r of mine) if (r.nm !== ch.name) {
        r.nm = ch.name;
        putRec(r);
      }
      return;
    }
    const list = await postJson('/api/characters/chats', { avatar_url: ch.avatar });
    const files = (Array.isArray(list) ? list : list && typeof list === 'object' && !list.error ? Object.values(list) : [])
      .filter((x) => x && x.file_name);
    const seen = new Set();
    for (const fi of files) {
      const file = String(fi.file_name).replace(/\.jsonl$/i, '');
      const k = ch.avatar + '/' + file;
      seen.add(k);
      const fsig = [fi.file_size ?? '', fi.chat_items ?? fi.message_count ?? '', fi.last_mes ?? ''].join('|');
      const old = mem.get(k);
      if (!full && old && old.sig === fsig) continue;
      const arr = await postJson('/api/chats/get', { ch_name: ch.name, file_name: file, avatar_url: ch.avatar });
      const rec = summarize(arr, { av: ch.avatar, nm: ch.name, f: file }, fsig);
      mem.set(k, rec);
      putRec(rec);
      agg = null;
    }
    for (const r of mine) {
      if (!seen.has(r.k)) {
        mem.delete(r.k);
        delRec(r.k);
        agg = null;
      }
    }
    meta.chars[ch.avatar] = sig;
  }
  // 翻一遍所有角色卡的聊天：第一次全翻，之后只翻有变化的
  function scan({ full = false } = {}) {
    if (st.running) return st.running;
    st.running = (async () => {
      await ready();
      const chars = (ctx().characters || []).filter((x) => x && x.avatar);
      if (!chars.length) return; // 角色列表还没读好：这次先不翻，免得把统计当成「卡都删了」清掉
      st.done = 0;
      st.total = chars.length;
      st.err = '';
      notify();
      const alive = new Set(chars.map((x) => x.avatar));
      for (const [k, r] of mem) {
        if (!alive.has(r.av)) { // 卡删掉了，它的统计也不留
          mem.delete(k);
          delRec(k);
          agg = null;
        }
      }
      let i = 0;
      const worker = async () => {
        while (i < chars.length) {
          const ch = chars[i++];
          try {
            await scanChar(ch, full);
          } catch (e) {
            st.err = errText(e);
            console.warn('[工作台] 读聊天记录失败', ch.name, e);
          }
          st.done++;
          notify();
        }
      };
      await Promise.all([worker(), worker()]);
      meta.last = Date.now();
      await saveMeta();
    })();
    notify();
    const p = st.running;
    p.catch((e) => {
      st.err = errText(e);
    }).finally(() => {
      st.running = null;
      notify();
    });
    return p;
  }
  // 打开工作台时：从没翻过、或者十分钟内没翻过，就在后台翻一遍
  async function autoScan() {
    await ready();
    if (st.running) return st.running;
    if (meta.last && Date.now() - meta.last < 10 * 60000) return null;
    return scan();
  }
  async function reset() {
    await ready();
    mem = new Map();
    meta = { chars: {}, last: 0 };
    agg = null;
    await quiet(tx('chats', 'readwrite', (s) => s.clear()));
    await saveMeta();
    return scan({ full: true });
  }
  // 正在聊的这个聊天：直接用内存里的消息更新，不用再找后端要
  async function live() {
    const c = ctx();
    if (c.groupId) return false;
    const ch = c.characters?.[c.characterId];
    const chat = c.chat;
    if (!ch?.avatar || !Array.isArray(chat) || !chat.length) return false;
    const id = (typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId) || '';
    if (!id) return false;
    await ready();
    const rec = summarize(chat, { av: ch.avatar, nm: ch.name, f: String(id).replace(/\.jsonl$/i, '') }, 'live');
    const old = mem.get(rec.k);
    if (old && old.n === rec.n && old.u === rec.u && old.t[rec.n - 1] === rec.t[rec.n - 1] && old.swN === rec.swN && old.ulMax === rec.ulMax) return false;
    mem.set(rec.k, rec);
    putRec(rec);
    agg = null;
    return true;
  }

  // ---------- 汇总：所有聊天合在一起算 ----------
  function build() {
    const recs = [...mem.values()].filter((r) => r.n && r.u.indexOf('1') >= 0); // 只有开场白、一句没回的不算「聊过」
    const chars = new Map();
    const days = new Map();
    const runs = [];
    const ny = [];
    const per = new Map();
    const floors = {};
    let msgs = 0;
    let m3 = null;
    let sun = null;
    let sw = { n: 0, t: 0, av: '' };
    let ulMax = 0;
    let ul500 = null;
    let ul2000 = null;
    let maxFloor = 0;
    let sunN = 0;
    for (const r of recs) {
      let C = chars.get(r.av);
      if (!C) chars.set(r.av, C = { av: r.av, nm: r.nm, segs: [], msgs: 0, first: 0, last: 0, days: new Set(), floor: 0, chats: 0 });
      C.chats++;
      C.msgs += r.n;
      msgs += r.n;
      if (r.n > C.floor) C.floor = r.n;
      if (r.n > maxFloor) maxFloor = r.n;
      for (const N of [100, 500, 1000, 3000]) {
        if (r.n < N) continue;
        let tt = 0;
        for (let j = N - 1; j < r.n && !tt; j++) tt = r.t[j];
        if (tt && (!floors[N] || tt < floors[N].t)) floors[N] = { t: tt, av: r.av };
      }
      if (r.swN > sw.n || (r.swN === sw.n && r.swT && r.swT < sw.t)) sw = { n: r.swN, t: r.swT, av: r.av };
      if (r.ulMax > ulMax) ulMax = r.ulMax;
      if (r.ul500 && (!ul500 || r.ul500 < ul500.t)) ul500 = { t: r.ul500, av: r.av };
      if (r.ul2000 && (!ul2000 || r.ul2000 < ul2000.t)) ul2000 = { t: r.ul2000, av: r.av };
      for (const [pk, pt] of Object.entries(r.per || {})) if (!per.has(pk) || pt < per.get(pk).t) per.set(pk, { t: pt, av: r.av });

      let sS = 0;
      let sE = 0;
      let sN = 0;
      let sMid = 0;
      let sM3 = 0;
      let sSun = 0;
      let prev = 0;
      let prevD = 0;
      const close = () => {
        if (!sN) return;
        const run = { s: sS, e: sE, n: sN, av: r.av };
        runs.push(run);
        C.segs.push(run);
        if (sM3 && (!m3 || sM3 < m3.t)) m3 = { t: sM3, av: r.av };
        if (sSun) sunN++;
        if (sSun && (!sun || sSun < sun.t)) sun = { t: sSun, av: r.av };
      };
      for (let i = 0; i < r.n; i++) {
        const t = r.t[i];
        if (!t) continue;
        const isU = r.u.charCodeAt(i) === 49;
        const d = dayNo(t);
        const h = hourOf(t);
        let D = days.get(d);
        if (!D) days.set(d, D = { d, n: 0, un: 0, first: t, fav: r.av, last: t, lav: r.av, hf: [], hl: [], ch: new Map(), uts: [], floor: 0 });
        D.n++;
        if (isU) {
          D.un++;
          D.uts.push(t);
        }
        if (t < D.first) {
          D.first = t;
          D.fav = r.av;
        }
        if (t > D.last) {
          D.last = t;
          D.lav = r.av;
        }
        if (!D.hf[h] || t < D.hf[h].t) D.hf[h] = { t, av: r.av };
        if (!D.hl[h] || t > D.hl[h].t) D.hl[h] = { t, av: r.av };
        const cf = D.ch.get(r.av);
        if (!cf) D.ch.set(r.av, { t, n: 1 });
        else {
          cf.n++;
          if (t < cf.t) cf.t = t;
        }
        if (i + 1 > D.floor) D.floor = i + 1;
        C.days.add(d);
        if (!C.first || t < C.first) C.first = t;
        if (t > C.last) C.last = t;
        if (prev && t >= prev && t - prev < GAP) {
          sE = t;
          sN++;
          if (d === prevD + 1) { // 跨过了零点
            const pdt = dayDate(prevD);
            if (pdt.getMonth() === 11 && pdt.getDate() === 31) ny.push({ t, av: r.av });
          }
        } else {
          close();
          sS = t;
          sE = t;
          sN = 1;
          sMid = dayStart(d + 1);
          sM3 = 0;
          sSun = 0;
        }
        if (!sM3 && sE - sS >= 3 * HOUR) sM3 = t;
        if (!sSun && t >= sMid + 5 * HOUR) sSun = t;
        prev = t;
        prevD = d;
      }
      close();
    }
    for (const C of chars.values()) {
      C.union = mergeSegs(C.segs);
      C.ms = segSum(C.union);
      delete C.segs;
    }
    runs.sort((a, b) => a.s - b.s);
    const union = mergeSegs(runs);
    return {
      at: Date.now(), msgs, chars, days, runs, union, total: segSum(union), sortedDays: [...days.keys()].sort((a, b) => a - b),
      m3, sun, sunN, ny, sw, ulMax, ul500, ul2000, per, maxFloor, floors, recs,
    };
  }
  let lastAgg = null;
  function get() {
    if (!mem) return null;
    if (!agg) agg = lastAgg = build();
    return agg;
  }
  // 每张卡最后一条消息是什么时候（按消息里写的时间，不看文件日期）；scanned = 上次翻完以后这张卡没再变过
  function lastTimes() {
    const out = new Map();
    for (const r of mem?.values?.() || []) {
      let i = (r.t?.length || 0) - 1;
      while (i >= 0 && !r.t[i]) i--;
      if (i >= 0 && r.t[i] > (out.get(r.av) || 0)) out.set(r.av, r.t[i]);
    }
    return out;
  }
  const scanned = (ch) => !!ch && meta?.chars?.[ch.avatar] === `${ch.date_last_chat || 0}|${ch.chat_size || 0}`;
  // 每个人设在哪些存档里说过话：[{ who: 人设头像, av: 卡, id: 存档名, nm, at }]
  const whoPlayed = () => [...(mem?.values() || [])].flatMap((r) => {
    let at = 0;
    for (const t of r.t || []) if (t > at) at = t;
    return Object.keys(r.per || {}).filter((k) => k.startsWith('a:')).map((k) => ({ who: k.slice(2), av: r.av, id: String(r.f).replace(/\.jsonl$/i, ''), nm: r.nm, n: r.n, at }));
  });
  return { whoPlayed, ready, scan, autoScan, reset, live, get, lastTimes, scanned, peek: () => agg || lastAgg, rec: (k) => mem?.get(k) || null, on, touch: notify, state: () => st, lastScan: () => meta.last };
})();

// 那一刻正在和谁聊
function whoAt(A, t) {
  if (!t || !A.runs.length) return '';
  let lo = 0;
  let hi = A.runs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (A.runs[mid].s <= t) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo - 1, k = 0; i >= 0 && k < 60; i--, k++) if (A.runs[i].e >= t) return A.runs[i].av;
  return A.runs[Math.max(0, lo - 1)]?.av || '';
}
function streakNow(A) {
  const today = dayNo(Date.now());
  let d = A.days.has(today) ? today : A.days.has(today - 1) ? today - 1 : null;
  if (d == null) return 0;
  let n = 0;
  while (A.days.has(d)) {
    n++;
    d--;
  }
  return n;
}
function bestStreak(A, from = -Infinity, to = Infinity) {
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of A.sortedDays) {
    if (d < from || d > to) continue;
    run = prev === d - 1 ? run + 1 : 1;
    prev = d;
    if (run > best) best = run;
  }
  return best;
}

// ---------- 数据统计类成就：全部从聊天记录里算，不用 API ----------
const FEST_ID = { yuandan: 264, shengdan: 265, chunjie: 266, chuxi: 267, yuanxiao: 268, qingren: 269, qixi: 270, zhongqiu: 271, birthday: 273 };
const round1 = (x) => Math.floor(x * 10) / 10;
function evalData(A, bday) {
  const R = {};
  const put = (id, ok, t, av, cur, max) => {
    R[id] = { ok: !!ok, t: ok ? t || 0 : 0, av: ok ? av || '' : '', cur: Math.min(cur || 0, max), max };
  };
  const chars = [...A.chars.values()];
  const ds = A.sortedDays;
  // 初次见面
  const firsts = chars.map((C) => ({ t: C.first, av: C.av })).filter((x) => x.t).sort((a, b) => a.t - b.t);
  put(1, firsts.length, firsts[0]?.t, firsts[0]?.av, firsts.length ? 1 : 0, 1);
  // 累计陪伴
  for (const [id, h] of [[246, 1], [247, 10], [249, 100], [252, 500], [255, 1000]]) {
    const t = reachAt(A.union, h * HOUR);
    put(id, t > 0, t, whoAt(A, t), round1(A.total / HOUR), h);
  }
  // 连续天数
  let run = 0;
  let best = 0;
  const hit = {};
  for (let i = 0; i < ds.length; i++) {
    run = i && ds[i] === ds[i - 1] + 1 ? run + 1 : 1;
    if (run > best) best = run;
    for (const N of [3, 7, 30, 100]) if (run === N && hit[N] == null) hit[N] = ds[i];
  }
  for (const [id, N] of [[248, 3], [251, 7], [253, 30], [256, 100]]) {
    const D = hit[N] != null ? A.days.get(hit[N]) : null;
    put(id, D, D?.first, D?.fav, best, N);
  }
  // 一口气聊完
  let longest = 0;
  for (const r of A.runs) if (r.e - r.s > longest) longest = r.e - r.s;
  put(250, A.m3, A.m3?.t, A.m3?.av, round1(longest / HOUR), 3);
  // 情有独钟
  let one = null;
  let maxC = 0;
  for (const C of chars) {
    if (C.ms > maxC) maxC = C.ms;
    const t = reachAt(C.union, 100 * HOUR);
    if (t && (!one || t < one.t)) one = { t, av: C.av };
  }
  put(254, one, one?.t, one?.av, round1(maxC / HOUR), 100);
  // 几点在聊
  const firstIn = (D, hs) => {
    let f = null;
    for (const h of hs) {
      const x = D.hf[h];
      if (x && (!f || x.t < f.t)) f = x;
    }
    return f;
  };
  for (const [id, hs] of [[257, [0, 1, 2, 3, 4]], [258, [6, 7]], [259, [12, 13]], [260, [3, 4]]]) {
    let b = null;
    for (const D of A.days.values()) {
      const x = firstIn(D, hs);
      if (x && (!b || x.t < b.t)) b = x;
    }
    put(id, b, b?.t, b?.av, b ? 1 : 0, 1);
  }
  // 全天候陪伴：早上、午后、晚上、深夜都聊过
  const P4 = [[6, 7, 8, 9, 10], [11, 12, 13, 14, 15, 16], [17, 18, 19, 20, 21, 22], [0, 1, 2, 3, 4, 5, 23]];
  let allDay = null;
  let maxP = 0;
  for (const D of A.days.values()) {
    let cnt = 0;
    let last = null;
    for (const hs of P4) {
      const f = firstIn(D, hs);
      if (!f) continue;
      cnt++;
      if (!last || f.t > last.t) last = f;
    }
    if (cnt > maxP) maxP = cnt;
    if (cnt === 4 && (!allDay || last.t < allDay.t)) allDay = last;
  }
  put(261, allDay, allDay?.t, allDay?.av, maxP, 4);
  put(262, A.sun, A.sun?.t, A.sun?.av, A.sun ? 1 : 0, 1);
  // 熬夜冠军：同一个月里有 10 天聊过凌晨 2 点
  const months = new Map();
  for (const d of ds) {
    const f = firstIn(A.days.get(d), [2, 3, 4]);
    if (!f) continue;
    const dt = dayDate(d);
    const key = dt.getFullYear() * 12 + dt.getMonth();
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(f);
  }
  let owl = null;
  let maxOwl = 0;
  for (const arr of months.values()) {
    if (arr.length > maxOwl) maxOwl = arr.length;
    if (arr.length >= 10 && (!owl || arr[9].t < owl.t)) owl = arr[9];
  }
  put(263, owl, owl?.t, owl?.av, maxOwl, 10);
  // 节日
  const festFirst = {};
  const perYear = new Map();
  const yearAdd = (y, k, t) => {
    if (!perYear.has(y)) perYear.set(y, new Map());
    const m = perYear.get(y);
    if (!m.has(k) || t < m.get(k)) m.set(k, t);
  };
  for (const d of ds) {
    const keys = festOf(d, bday);
    if (!keys.length) continue;
    const D = A.days.get(d);
    for (const k of keys) {
      if (!festFirst[k]) festFirst[k] = { t: D.first, av: D.fav };
      yearAdd(dayDate(d).getFullYear(), k, D.first);
    }
  }
  for (const [k, id] of Object.entries(FEST_ID)) {
    const x = festFirst[k];
    put(id, x, x?.t, x?.av, x ? 1 : 0, 1);
  }
  let ny = null;
  for (const x of A.ny) {
    if (!ny || x.t < ny.t) ny = x;
    yearAdd(new Date(x.t).getFullYear(), 'kuanian', x.t);
  }
  put(272, ny, ny?.t, ny?.av, ny ? 1 : 0, 1);
  let yy = 0;
  let maxF = 0;
  for (const m of perYear.values()) {
    const ts = [...m.values()].sort((a, b) => a - b);
    if (ts.length > maxF) maxF = ts.length;
    if (ts.length >= 8 && (!yy || ts[7] < yy)) yy = ts[7];
  }
  put(274, yy, yy, whoAt(A, yy), maxF, 8);
  // 字数、楼层
  put(275, A.ul500, A.ul500?.t, A.ul500?.av, A.ulMax, 500);
  put(281, A.ul2000, A.ul2000?.t, A.ul2000?.av, A.ulMax, 2000);
  for (const [id, N] of [[276, 100], [277, 500], [280, 1000], [282, 3000]]) {
    const x = A.floors[N];
    put(id, x, x?.t, x?.av, A.maxFloor, N);
  }
  // 话痨本痨：一天里自己发了 100 条
  let talk = null;
  let maxU = 0;
  for (const D of A.days.values()) {
    if (D.un > maxU) maxU = D.un;
    if (D.uts.length < 100) continue;
    const t = D.uts.slice().sort((a, b) => a - b)[99];
    if (!talk || t < talk.t) talk = { t, av: whoAt(A, t) };
  }
  put(278, talk, talk?.t, talk?.av, maxU, 100);
  put(279, A.sw.n >= 20, A.sw.t, A.sw.av, A.sw.n, 20);
  // 角色数
  for (const [id, N] of [[283, 10], [285, 50], [288, 100], [290, 200]]) {
    const x = firsts[N - 1];
    put(id, x, x?.t, x?.av, firsts.length, N);
  }
  let flip = null;
  let maxCh = 0;
  for (const D of A.days.values()) {
    if (D.ch.size > maxCh) maxCh = D.ch.size;
    if (D.ch.size < 5) continue;
    const x = [...D.ch.entries()].map(([av, v]) => ({ t: v.t, av })).sort((a, b) => a.t - b.t)[4];
    if (!flip || x.t < flip.t) flip = x;
  }
  put(284, flip, flip?.t, flip?.av, maxCh, 5);
  const ps = [...A.per.values()].sort((a, b) => a.t - b.t);
  put(286, ps.length >= 10, ps[9]?.t, ps[9]?.av, ps.length, 10);
  // 好久不见：和同一个角色隔了 90 天又聊起来
  let again = null;
  let maxGap = 0;
  for (const C of chars) {
    const u = C.union;
    for (let i = 1; i < u.length; i++) {
      const g = u[i][0] - u[i - 1][1];
      if (g > maxGap) maxGap = g;
      if (g >= 90 * DAY && (!again || u[i][0] < again.t)) again = { t: u[i][0], av: C.av };
    }
  }
  put(287, again, again?.t, again?.av, Math.floor(maxGap / DAY), 90);
  // 从一而终：连续 30 天只和同一个角色聊
  let loyal = null;
  let runL = 0;
  let bestL = 0;
  let prevD = null;
  let prevAv = null;
  for (const d of ds) {
    const D = A.days.get(d);
    const only = D.ch.size === 1 ? [...D.ch.keys()][0] : null;
    runL = only && prevD === d - 1 && prevAv === only ? runL + 1 : only ? 1 : 0;
    prevD = d;
    prevAv = only;
    if (runL > bestL) bestL = runL;
    if (runL === 30 && !loyal) loyal = { t: D.first, av: only };
  }
  put(289, loyal, loyal?.t, loyal?.av, bestL, 30);
  const N = dataCounts(A, bday);
  for (const [id, r] of Object.entries(R)) r.n = r.ok ? Math.max(1, N[id] || 1) : 0;
  return R;
}
// 数据类成就各「达成过几次」：能重复发生的才数（比如熬夜的天数、过了几次节日），累计到某个数的就算 1 次
function dataCounts(A, bday) {
  const C = {};
  const days = [...A.days.values()];
  const chars = [...A.chars.values()];
  const recs = A.recs || [];
  const ds = A.sortedDays;
  C[1] = chars.length;
  const runs = [];
  let run = 0;
  for (let i = 0; i < ds.length; i++) {
    run = i && ds[i] === ds[i - 1] + 1 ? run + 1 : 1;
    if (i === ds.length - 1 || ds[i + 1] !== ds[i] + 1) runs.push(run);
  }
  for (const [id, n] of [[248, 3], [251, 7], [253, 30], [256, 100]]) C[id] = runs.filter((x) => x >= n).length;
  C[250] = A.runs.filter((r) => r.e - r.s >= 3 * HOUR).length;
  C[254] = chars.filter((c) => c.ms >= 100 * HOUR).length;
  const has = (D, hs) => hs.some((h) => D.hf[h]);
  C[257] = days.filter((D) => has(D, [0, 1, 2, 3, 4])).length;
  C[258] = days.filter((D) => has(D, [6, 7])).length;
  C[259] = days.filter((D) => has(D, [12, 13])).length;
  C[260] = days.filter((D) => has(D, [3, 4])).length;
  const P4 = [[6, 7, 8, 9, 10], [11, 12, 13, 14, 15, 16], [17, 18, 19, 20, 21, 22], [0, 1, 2, 3, 4, 5, 23]];
  C[261] = days.filter((D) => P4.every((hs) => has(D, hs))).length;
  C[262] = A.sunN || 0;
  const months = new Map();
  for (const D of days) {
    if (!has(D, [2, 3, 4])) continue;
    const dt = dayDate(D.d);
    const k = dt.getFullYear() * 12 + dt.getMonth();
    months.set(k, (months.get(k) || 0) + 1);
  }
  C[263] = [...months.values()].filter((x) => x >= 10).length;
  const years = new Map();
  for (const d of ds) {
    for (const k of festOf(d, bday)) {
      C[FEST_ID[k]] = (C[FEST_ID[k]] || 0) + 1;
      const y = dayDate(d).getFullYear();
      if (!years.has(y)) years.set(y, new Set());
      years.get(y).add(k);
    }
  }
  for (const x of A.ny) {
    const y = new Date(x.t).getFullYear();
    if (!years.has(y)) years.set(y, new Set());
    years.get(y).add('kuanian');
  }
  C[272] = new Set(A.ny.map((x) => new Date(x.t).getFullYear())).size;
  C[274] = [...years.values()].filter((s) => s.size >= 8).length;
  C[275] = recs.reduce((n, r) => n + (r.ul500n ?? (r.ul500 ? 1 : 0)), 0);
  C[281] = recs.reduce((n, r) => n + (r.ul2000n ?? (r.ul2000 ? 1 : 0)), 0);
  for (const [id, f] of [[276, 100], [277, 500], [280, 1000], [282, 3000]]) C[id] = recs.filter((r) => r.n >= f).length;
  C[278] = days.filter((D) => D.un >= 100).length;
  C[279] = recs.reduce((n, r) => n + (r.sw20 ?? (r.swN >= 20 ? 1 : 0)), 0);
  C[284] = days.filter((D) => D.ch.size >= 5).length;
  let again = 0;
  for (const c of chars) for (let i = 1; i < c.union.length; i++) if (c.union[i][0] - c.union[i - 1][1] >= 90 * DAY) again++;
  C[287] = again;
  let loyal = 0;
  let runL = 0;
  let prevD = null;
  let prevAv = null;
  for (const d of ds) {
    const D = A.days.get(d);
    const only = D.ch.size === 1 ? [...D.ch.keys()][0] : null;
    runL = only && prevD === d - 1 && prevAv === only ? runL + 1 : only ? 1 : 0;
    if (runL === 30) loyal++;
    prevD = d;
    prevAv = only;
  }
  C[289] = loyal;
  return C;
}

// ---------- 成就清单、点亮记录、解锁提醒 ----------
function charName(av) {
  if (!av) return '';
  const ch = (ctx().characters || []).find((x) => x && x.avatar === av);
  return ch?.name || Stats.get()?.chars.get(av)?.nm || '';
}
const Ach = (() => {
  let data = null;
  let loading = null;
  let prog = {};
  let progFor = null;
  let progBday = null;
  let aiVer = 0;
  let progAi = -1;
  function load() {
    if (data) return Promise.resolve(data);
    if (!loading) {
      loading = P.fetch(new URL('achievements/achievements.json', EXT_URL), { cache: 'no-cache' })
        .then((r) => {
          if (!r.ok) throw new Error(`成就清单读不到（${r.status}）`);
          return r.json();
        })
        .then(async (j) => {
          j.byId = new Map(j.items.map((x) => [x.id, x]));
          try {
            const r = await P.fetch(new URL('achievements/frames/index.json', EXT_URL), { cache: 'no-cache' });
            j.frames = r.ok ? await r.json() : {};
          } catch (e) {
            j.frames = {};
          }
          data = j;
          return j;
        })
        .catch((e) => {
          loading = null;
          throw e;
        });
    }
    return loading;
  }
  const badgeUrl = (id) => new URL(`achievements/badges/${id}.webp`, EXT_URL).href;
  // 点亮记录和小设置都存在酒馆的扩展设置里（跟着酒馆走，不会因为清缓存丢）
  function cfg() {
    const s = ctx().extensionSettings?.xf_workbench;
    return s && typeof s === 'object' && s.ach && typeof s.ach === 'object' ? s.ach : {};
  }
  function saveCfg(mut) {
    const c = ctx();
    if (!c.extensionSettings) return;
    let s = c.extensionSettings.xf_workbench;
    if (!s || typeof s !== 'object') s = c.extensionSettings.xf_workbench = {};
    if (!s.ach || typeof s.ach !== 'object') s.ach = {};
    mut(s.ach);
    c.saveSettingsDebounced?.();
  }
  const unlocked = () => cfg().u || {};
  // 每个成就现在的进度：数据类从聊天记录算，剧情类从副 API 记下的原文算（有变化才重算）
  function progress() {
    const A = Stats.get();
    const bday = cfg().bday || '';
    if (progFor !== A || progBday !== bday || progAi !== aiVer) {
      prog = { ...(A ? evalData(A, bday) : {}), ...(data ? evalAI(data, cfg(), Stats.rec) : {}) };
      progFor = A;
      progBday = bday;
      progAi = aiVer;
    }
    return prog;
  }
  const ev = () => cfg().ev || {};
  // 记一笔剧情证据；同一件事（同一句原文、同一楼同一个人、隔一两楼又说到同一个人）只记一次
  function addEvidence(id, e) {
    const list = ev()[id] || [];
    const nq = normQ(e.q);
    const nk = normKey(e.key);
    const dup = list.some((x) => x.k === e.k && (normQ(x.q) === nq || (x.f === e.f && normKey(x.key) === nk)
      || (nk && Math.abs(x.f - e.f) <= 3 && normKey(x.key) === nk)));
    if (dup) return false;
    const it = data?.byId.get(+id);
    const keep = Math.max(20, (parseInt(it?.target, 10) || 1) + 5);
    saveCfg((a) => {
      a.ev = { ...(a.ev || {}) };
      a.cnt = { ...(a.cnt || {}) };
      a.cnt[id] = Math.max(a.cnt[id] || 0, (a.ev[id] || []).length) + 1;
      a.ev[id] = [...(a.ev[id] || []), e].slice(-keep);
    });
    aiVer++;
    return true;
  }
  // 那一楼换了回复：那一楼记下的证据作废（已经点亮的不收回）
  function dropEvidence(k, f, keepIf = () => false) {
    let hit = false;
    const cur = ev();
    const next = {};
    const gone = {};
    for (const [id, list] of Object.entries(cur)) {
      const keep = list.filter((e) => !(e.k === k && e.f === f) || keepIf(id, e));
      if (keep.length !== list.length) {
        hit = true;
        gone[id] = list.length - keep.length;
      }
      next[id] = keep;
    }
    if (!hit) return;
    saveCfg((a) => {
      a.ev = next;
      a.cnt = { ...(a.cnt || {}) };
      for (const [id, g] of Object.entries(gone)) if (a.cnt[id]) a.cnt[id] = Math.max(0, a.cnt[id] - g);
    });
    aiVer++;
  }
  async function evaluate({ quiet = false, aiOnly = !cfg().scanned } = {}) {
    await load();
    await Stats.ready();
    // aiOnly：以前的聊天还没补算完时只看剧情类，免得把补算出来的数据类一个个弹出来
    if (!Stats.get() && !aiOnly) return [];
    const res = progress();
    const u = { ...unlocked() };
    const fresh = [];
    let changed = false;
    for (const [id, r] of Object.entries(res)) {
      if (!r.ok || !data.byId.has(+id)) continue;
      if (aiOnly && data.byId.get(+id).kind === 'data') continue;
      const old = u[id];
      if (!old) {
        u[id] = [r.t || Date.now(), r.av || '', charName(r.av), Date.now(), ...(r.q ? [r.q, r.f] : [])];
        fresh.push(+id);
        changed = true;
      } else if (r.t && old[0] && r.t < old[0] - 60000) { // 翻到了更早的记录
        u[id] = [r.t, r.av || '', charName(r.av), old[3] || Date.now(), ...(r.q ? [r.q, r.f] : old.slice(4, 6))];
        changed = true;
      }
    }
    if (changed) {
      saveCfg((a) => { a.u = u; });
      Stats.touch(); // 让「当前」页的最近解锁跟着变
    }
    if (!quiet && fresh.length && cfg().pop !== false) popup(fresh);
    return fresh;
  }
  // ---------- 「解锁成就」：放在顶栏下面靠右，免得挡住正在滑动的手指 ----------
  function popTop() {
    for (const id of ['top-settings-holder', 'top-bar']) {
      const r = doc.getElementById(id)?.getBoundingClientRect?.();
      if (r && r.height > 0 && r.bottom > 0 && r.bottom < 200) return `${Math.round(r.bottom + 8)}px`;
    }
    return 'calc(var(--topBarBlockSize, 50px) + env(safe-area-inset-top, 0px) + 8px)';
  }
  const queue = [];
  let showing = false;
  function popup(ids) {
    queue.push(...ids);
    if (!showing) next();
  }
  function next() {
    const id = queue.shift();
    if (id == null || !data) {
      showing = false;
      return;
    }
    showing = true;
    const it = data.byId.get(id);
    if (!it) return next();
    const more = queue.length > 2 ? queue.length : 0;
    let gone = false;
    const hide = () => {
      if (gone) return;
      gone = true;
      box.style.transform = 'translateX(130%)';
      box.style.opacity = '0';
      setTimeout(() => {
        box.remove();
        next();
      }, 380);
    };
    const box = el('div', {
      className: 'xfw-achpop r' + it.rar,
      onclick: () => {
        hide();
        openCompanion({ view: 'ach', ach: id }).catch((e) => console.warn(e));
      },
      style: {
        position: 'fixed', right: '10px', top: popTop(), zIndex: '100001',
        display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 14px 8px 9px', maxWidth: 'min(320px, calc(100vw - 20px))',
        borderRadius: '16px', background: 'var(--SmartThemeBlurTintColor, rgba(30, 30, 30, 0.96))', color: 'var(--SmartThemeBodyColor, #eee)',
        border: `1.5px solid ${RAR_COLOR[it.rar]}`, boxShadow: `0 8px 24px rgba(0, 0, 0, 0.28), 0 0 14px ${RAR_COLOR[it.rar]}66`,
        transform: 'translateX(130%)', opacity: '1', transition: 'transform 0.38s ease, opacity 0.38s ease', cursor: 'pointer', boxSizing: 'border-box',
        backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
      },
    }, [
      badgeEl(it, { got: true, size: '46px' }),
      el('div', { style: { minWidth: '0', lineHeight: '1.3' } }, [
        el('div', { textContent: more ? `解锁成就 · 还有 ${more} 个` : '解锁成就', style: { fontSize: '0.72em', opacity: '0.7' } }),
        el('div', { textContent: it.name, style: { fontWeight: 'bold', fontSize: '1em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }),
        el('div', { textContent: `${RAR_NAME[it.rar]} · ${data.packs[it.pack] || ''}`, style: { fontSize: '0.72em', color: RAR_COLOR[it.rar], fontWeight: 'bold', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }),
      ]),
    ]);
    doc.body.append(box);
    Sfx.play(it.rar);
    requestAnimationFrame(() => requestAnimationFrame(() => { box.style.transform = 'translateX(0)'; }));
    setTimeout(hide, more ? 3000 : 4800);
  }
  const countOf = (id) => progress()[id]?.n || 0;
  const frameUrl = (k) => (data?.frames?.[k] ? new URL(`achievements/frames/${data.frames[k]}`, EXT_URL).href : '');
  const starUrls = () => (Array.isArray(data?.frames?.stars) ? data.frames.stars.map((f) => new URL(`achievements/frames/${f}`, EXT_URL).href) : []);
  return {
    countOf, frameUrl, starUrls,
    load, data: () => data, item: (id) => data?.byId.get(+id) || null, badgeUrl, cfg, saveCfg, unlocked, progress, evaluate, popup, ev, addEvidence, dropEvidence,
  };
})();

// 徽章：外圈颜色 = 稀有度；没点亮的是灰的，隐藏的再暗一点
// 达成次数到了 5 / 20 / 50 次，右上角顺着圆框斜挂一个小装饰（蝴蝶结 → 蝴蝶结和小花 → 带飘带的大蝴蝶结）；100 次换成白金钻石框（图：g老师）
const TIERS = [[100, ''], [50, 'grand'], [20, 'flowers'], [5, 'bow']];
// 小装饰的位置（中心点 left / top，宽度，都相对徽章）：蝴蝶结压在框上；
// 50 次的大蝴蝶结两条飘带的弧度正好和圆框一样，整个顺着框搭在右上角，下沿贴着框
const ORNAMENT_POS = { bow: ['86%', '14%', '54%'], flowers: ['86%', '14%', '54%'], grand: ['89.7%', '10.3%', '80%'] };
// 累计到某个数就算的（时长、角色数、人设数），只会达成一次，不挂装饰
// 连续聊天那一组（3 / 7 / 30 / 100 天）本身就分了档，低档不再数次数
const ONCE_ONLY = new Set([246, 247, 249, 252, 255, 283, 285, 286, 288, 290, 248, 251, 253, 256]);
function badgeEl(it, opts = {}) {
  const face = badgeFace(it, opts);
  const n = opts.got && !ONCE_ONLY.has(it.id) ? (opts.n ?? Ach.countOf(it.id)) : 0;
  const tier = TIERS.find(([x]) => n >= x)?.[1];
  const diamond = n >= 100 && Ach.frameUrl('diamond');
  const corner = tier && Ach.frameUrl(tier);
  if (!diamond && !corner) return face;
  const size = opts.size || '56px';
  const wrap = el('div', { className: 'xfw-badgewrap' + (n >= 100 ? ' t100' : n >= 50 ? ' t50' : n >= 20 ? ' t20' : ' t5'), style: { position: 'relative', width: size, height: size, flexShrink: '0' } }, [face]);
  if (diamond) {
    face.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.22)';
    wrap.append(el('img', { src: diamond, alt: '', className: 'xfw-frame', draggable: false, style: { position: 'absolute', left: '-11%', top: '-11%', width: '122%', height: '122%', pointerEvents: 'none' } }));
    // 框上几颗一闪一闪的小星星（图：g老师）；每个徽章挑的星星和节奏都不太一样
    const stars = Ach.starUrls();
    // [角度（0 = 正右，顺时针）, 离中心多远, 大小]，都相对徽章
    const spots = [[-58, 0.6, 24], [16, 0.61, 15], [128, 0.6, 19], [214, 0.62, 13]];
    spots.forEach(([deg, r, w], i) => {
      if (!stars.length) return;
      const a = (deg * Math.PI) / 180;
      wrap.append(el('img', {
        src: stars[(it.id * 3 + i * 2) % stars.length], alt: '', className: 'xfw-star', draggable: false,
        style: { position: 'absolute', left: `${50 + r * 100 * Math.cos(a)}%`, top: `${50 + r * 100 * Math.sin(a)}%`, width: `${w}%`, height: 'auto',
          transform: 'translate(-50%, -50%)', pointerEvents: 'none', animationDelay: `${-(i * 0.7 + (it.id % 5) * 0.35).toFixed(2)}s` },
      }));
    });
  }
  if (corner) {
    const [left, top, width] = ORNAMENT_POS[tier] || ORNAMENT_POS.bow;
    wrap.append(el('img', {
      src: corner, alt: '', className: 'xfw-ornament ' + tier, draggable: false,
      style: { position: 'absolute', left, top, width, height: 'auto', transform: 'translate(-50%, -50%) rotate(45deg)', pointerEvents: 'none', filter: 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.25))' },
    }));
  }
  return wrap;
}
function badgeFace(it, { got = false, size = '56px', secret = false } = {}) {
  const ring = RAR_COLOR[it.rar] || '#999';
  const face = el('div', {
    className: `xfw-badge r${it.rar}${got ? ' got' : ' locked'}${secret ? ' secret' : ''}`,
    style: {
      width: size, height: size, borderRadius: '50%', flexShrink: '0', position: 'relative', overflow: 'hidden', boxSizing: 'border-box',
      background: got ? 'transparent' : 'rgba(127, 127, 127, 0.14)',
      boxShadow: got ? `0 0 0 3px ${ring}, 0 2px 6px rgba(0, 0, 0, 0.22)${it.rar === 4 ? `, 0 0 12px ${ring}aa` : ''}` : `0 0 0 2px ${ring}99`,
    },
  });
  face.append(el('img', {
    src: Ach.badgeUrl(it.id), loading: 'lazy', alt: '', draggable: false,
    style: {
      width: '116%', height: '116%', margin: '-8%', display: 'block', pointerEvents: 'none',
      filter: got ? 'none' : secret ? 'grayscale(1) brightness(0.3)' : 'grayscale(1)', opacity: got ? '1' : secret ? '0.35' : '0.42',
    },
  }));
  if (!got) {
    face.append(el('span', {
      textContent: secret ? '?' : '🔒',
      style: { position: 'absolute', inset: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: `calc(${size} * 0.32)`, fontWeight: 'bold', opacity: '0.75' },
    }));
  }
  return face;
}

// ---------- 小格式 ----------
const fmtNum = (n) => (n >= 10000 ? `${round1(n / 10000)} 万` : Number(n || 0).toLocaleString('en-US'));
const fmtCount = (n, unit) => (n >= 10000 ? `${round1(n / 10000)} 万${unit}` : `${fmtNum(n)} ${unit}`);
function fmtDur(ms) {
  const h = Math.floor(ms / HOUR);
  const m = Math.floor((ms % HOUR) / 60000);
  return h ? `${h} 小时 ${pad2(m)} 分` : `${m} 分`;
}
const fmtHours = (ms) => (ms >= 10 * HOUR ? `${Math.round(ms / HOUR)} 小时` : ms >= HOUR ? `${round1(ms / HOUR)} 小时` : `${Math.floor(ms / 60000)} 分`);
const WEEK = '日一二三四五六';
function fmtDay(d, withYear) {
  const dt = dayDate(d);
  return `${withYear || dt.getFullYear() !== new Date().getFullYear() ? dt.getFullYear() + ' 年 ' : ''}${dt.getMonth() + 1} 月 ${dt.getDate()} 日`;
}
function clockWord(t) {
  const dt = new Date(t);
  const h = dt.getHours();
  const word = h < 5 ? '凌晨' : h < 8 ? '早上' : h < 11 ? '上午' : h < 13 ? '中午' : h < 17 ? '下午' : h < 19 ? '傍晚' : '晚上';
  const h12 = h > 12 && word !== '凌晨' ? h - 12 : h;
  return `${word} ${h12}:${pad2(dt.getMinutes())}`;
}
const fmtStamp = (t) => {
  const dt = new Date(t);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
};
const hourWord = (h) => {
  const x = ((h % 24) + 24) % 24;
  if (x === 0) return '午夜 12 点';
  if (x < 5) return `凌晨 ${x} 点`;
  if (x < 12) return `${x < 8 ? '早上' : '上午'} ${x} 点`;
  if (x === 12) return '中午 12 点';
  return `${x < 18 ? '下午' : '晚上'} ${x - 12} 点`;
};

// 扫描 → 算成就；第一次是补算，只说一声总数，不一个个弹
async function syncAch() {
  try {
    const first = !Ach.cfg().scanned;
    if (first && !Stats.lastScan()) return; // 还没真正翻完过一遍
    const fresh = await Ach.evaluate({ quiet: first, aiOnly: false });
    if (first) {
      Ach.saveCfg((a) => { a.scanned = Date.now(); });
      if (fresh.length) toast('success', `以前的聊天记录翻完啦，一口气点亮了 ${fresh.length} 个成就 ✨`);
    }
  } catch (e) {
    console.warn('[工作台] 成就没算出来', e);
  }
}
function kickScan(kind) {
  const p = kind === 'reset' ? Stats.reset() : kind === 'full' ? Stats.scan({ full: true }) : Stats.autoScan();
  Promise.resolve(p).then((r) => (r === null && !Ach.cfg().scanned ? null : syncAch())).catch((e) => toast('warning', '聊天记录没翻完：' + errText(e)));
  return p;
}
// 聊天时：每次有新消息，过几秒在后台更新一下正在聊的这个聊天，看看有没有新点亮的
function hookCompanion() {
  try {
    Sfx.arm();
  } catch (e) { /* 没有声音也不影响别的 */ }
  const c = ctx();
  const es = c.eventSource;
  const et = c.eventTypes || {};
  if (!es?.on) return;
  let timer = 0;
  const kick = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        if (!Ach.cfg().scanned) return; // 还没补算过：等第一次打开工作台再说
        if (await Stats.live()) await Ach.evaluate();
      } catch (e) {
        console.warn('[工作台] 陪伴统计没更新上', e);
      }
    }, 4000);
  };
  for (const k of ['MESSAGE_RECEIVED', 'MESSAGE_SENT', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED']) if (et[k]) es.on(et[k], kick);
  if (et.MESSAGE_RECEIVED) es.on(et.MESSAGE_RECEIVED, (id, type) => Judge.kick(type));
}

// ==========================================================
//  剧情类成就：聊天时用「副 API」读最近几楼正文，判断有没有达成
//  密钥只存在这台设备的酒馆设置里；以前的聊天不补判
// ==========================================================
// 累计怎么数：同一个 key（挽回者 / 店 / 目击者）要攒够 → GROUP；不同 key 的个数 → DISTINCT；其余按次数
const AI_GROUP = new Set([10, 12, 323, 358, 394]);
const AI_DISTINCT = new Set([108, 109, 111, 121, 137, 349, 151]);
// 谁的记录能顺带给谁加数（比如「追妻火葬场」的三次也算进「骨灰都扬了」）
const AI_FEEDS = (() => {
  const pairs = [[10, 12], [108, 109], [108, 111], [109, 111], [5, 110], [6, 110], [108, 110], [109, 110], [111, 110], [28, 30], [30, 31], [30, 33], [31, 33]];
  for (const id of [28, 29, 32, 34, 35, 36]) pairs.push([id, 31], [id, 33]); // 各种好运都算「幸运」
  for (let id = 304; id <= 323; id++) if (id !== 319) pairs.push([id, 319]); // 人间值得：本包的日常小事
  const out = new Map();
  const inn = new Map();
  for (const [a, b] of pairs) {
    if (!out.has(a)) out.set(a, []);
    out.get(a).push(b);
    if (!inn.has(b)) inn.set(b, []);
    inn.get(b).push(a);
  }
  return { out, inn };
})();
const normKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
const normQ = (s) => String(s || '').replace(/[\s「」『』“”"'‘’《》〈〉()（）【】\[\]*_~`…—\-·,，.。!！?？:：;；、]/g, '');
function evalAI(data, cfg, recOf) {
  const ev = cfg.ev || {};
  const alias = cfg.alias || {};
  const canon = (k, key) => {
    const s = normKey(key);
    if (!s) return '';
    for (const g of alias[k] || []) if (g.some((x) => normKey(x) === s)) return normKey(g[0]);
    return s;
  };
  const R = {};
  for (const it of data.items) {
    if (it.kind === 'data') continue;
    const target = parseInt(it.target, 10) || 1;
    const seen = new Set();
    const list = [];
    for (const sid of [it.id, ...(AI_FEEDS.inn.get(it.id) || [])]) {
      for (const e of ev[sid] || []) {
        const dk = `${e.k}|${e.f}|${normQ(e.q).slice(0, 16)}`;
        if (seen.has(dk)) continue;
        seen.add(dk);
        list.push(e);
      }
    }
    list.sort((a, b) => a.t - b.t);
    let best = null;
    let cur = 0;
    let keys = null;
    if (it.id === 11) { // 白头偕老：成婚那一楼之后再新增 500 楼
      for (const e of ev[11] || []) {
        const r = recOf(e.k);
        if (!r) continue;
        const after = r.n - 1 - e.f;
        if (after > cur) cur = after;
        if (after >= 500) {
          const t = r.t[e.f + 500] || e.t;
          if (!best || t < best.t) best = { t, av: e.av };
        }
      }
    } else if (it.id === 110) { // 雨露均沾：同一天三张不同的卡
      const byDay = new Map();
      for (const e of list) {
        const d = dayNo(e.t);
        if (!byDay.has(d)) byDay.set(d, new Set());
        const s = byDay.get(d);
        if (s.has(e.av)) continue;
        s.add(e.av);
        if (s.size > cur) cur = s.size;
        if (s.size >= 3 && !best) best = { t: e.t, av: e.av, q: e.q, f: e.f };
      }
    } else {
      const perChat = it.scope === '同一个聊天';
      const mode = AI_DISTINCT.has(it.id) ? 'distinct' : AI_GROUP.has(it.id) ? 'group' : 'total';
      const buckets = new Map();
      for (const e of list) {
        const b = perChat ? e.k : '*';
        if (!buckets.has(b)) buckets.set(b, { n: 0, keys: new Map() });
        const B = buckets.get(b);
        let n;
        if (mode === 'total') n = ++B.n;
        else {
          const key = canon(e.k, e.key) || `#${e.f}`;
          const c = (B.keys.get(key) || 0) + 1;
          B.keys.set(key, c);
          n = mode === 'distinct' ? B.keys.size : c;
        }
        if (n > cur) {
          cur = n;
          keys = mode === 'total' ? null : B.keys;
        }
        if (n >= target && !best) best = { t: e.t, av: e.av, q: e.q, f: e.f };
      }
    }
    const max = it.id === 11 ? 500 : target;
    // 达成次数：单项 = 发生过几次；累计的 = 攒满过几轮
    let n = 0;
    if (it.id === 11) {
      for (const e of ev[11] || []) {
        const r = recOf(e.k);
        if (r && r.n - 1 - e.f >= 500) n++;
      }
    } else if (it.id === 110) {
      const byDay = new Map();
      for (const e of list) {
        const d = dayNo(e.t);
        if (!byDay.has(d)) byDay.set(d, new Set());
        byDay.get(d).add(e.av);
      }
      n = [...byDay.values()].filter((x) => x.size >= 3).length;
    } else if (target <= 1) {
      n = Math.max((ev[it.id] || []).length, cfg.cnt?.[it.id] || 0);
    } else if (best) {
      const perChat = it.scope === '同一个聊天';
      const mode = AI_DISTINCT.has(it.id) ? 'distinct' : AI_GROUP.has(it.id) ? 'group' : 'total';
      if (!perChat && mode === 'total') n = Math.floor(list.length / target);
      else {
        const per = new Map();
        for (const e of list) {
          const b = perChat ? e.k : '*';
          if (!per.has(b)) per.set(b, new Map());
          const key = mode === 'total' ? '#' : canon(e.k, e.key) || `#${e.f}`;
          per.get(b).set(key, (per.get(b).get(key) || 0) + 1);
        }
        for (const m of per.values()) {
          if (mode === 'distinct') n += Math.floor(m.size / target);
          else for (const c of m.values()) n += Math.floor(c / target);
        }
      }
      n = Math.max(1, n);
    }
    if (best && !n) n = 1;
    R[it.id] = { n, ok: !!best, t: best?.t || 0, av: best?.av || '', q: best?.q || '', f: best?.f ?? -1, cur: Math.min(cur, max), max, list, keys };
  }
  return R;
}

const Judge = (() => {
  const log = [];
  let busy = null;
  let again = false;
  let timer = 0;
  const api = () => Ach.cfg().api || {};
  const configured = (a = api()) => !!(String(a.url || '').trim() && String(a.key || '').trim() && String(a.model || '').trim());
  // 小兔的副 API：单独设了、而且这个功能勾上了，就用它；不然用成就判定那个
  const SMART_FEATS = [['pick', '挑张卡'], ['muse', '给灵感'], ['letter', '写来信'], ['sort', '小兔分类'], ['sum', '写简介']];
  const SMART_DEF = { pick: true, muse: true, letter: true, sort: false, sum: false };
  const smartUse = () => ({ ...SMART_DEF, ...((Ach.cfg().api2 || {}).use || {}) });
  const useSmart = (f) => (Ach.cfg().api2 || {}).same === false && !!smartUse()[f];
  const apiFor = (f) => (useSmart(f) ? Ach.cfg().api2 || {} : api());
  const configuredFor = (f) => configured(apiFor(f));
  const missFor = (f) => (useSmart(f) ? '「小兔的副 API」还没填好：在右上角 ⚙ 设置 → 副 API 里填一下' : '先在右上角 ⚙ 设置里填好副 API，小兔才能帮忙');
  const enabled = () => configured() && api().on !== false;
  const every = () => Math.max(1, parseInt(api().every, 10) || 1);
  function endpoint(u) {
    let s = String(u || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    if (/\/chat\/completions$/i.test(s)) return s;
    if (/\/v\d+[a-z0-9]*$/i.test(s) || /\/openai$/i.test(s)) return s + '/chat/completions';
    return s + '/v1/chat/completions';
  }
  const modelsUrl = (u) => endpoint(u).replace(/\/chat\/completions$/i, '/models');
  const CORS_MSG = '连不上：这个接口不让网页直接访问（跨域），或者地址打错了。可以换一个支持网页直连的地址；电脑或 Termux 版酒馆也可以在 config.yaml 里把 enableCorsProxy 打开。';
  const TIMEOUT_MSG = '超时了：网络太慢，或者接口一直没回。';
  // 先直连；被浏览器拦了（跨域）就试酒馆自带的转发（TT 自带，电脑版要在 config.yaml 打开）
  async function send(url, init) {
    try {
      return await P.fetch(url, init);
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error(TIMEOUT_MSG);
      let r = null;
      try {
        r = await P.fetch(apiUrl('proxy/' + url), { ...init, headers: { ...init.headers, ...(stHeaders()['X-CSRF-Token'] ? { 'X-CSRF-Token': stHeaders()['X-CSRF-Token'] } : {}) } });
      } catch (e2) {
        if (e2?.name === 'AbortError') throw new Error(TIMEOUT_MSG);
      }
      if (r && !(r.status === 404 && /html/i.test(r.headers.get('content-type') || ''))) return r;
      throw new Error(CORS_MSG);
    }
  }
  function explain(status, text) {
    const t = String(text || '').toLowerCase();
    if (status === 401 || status === 403) return `密钥不对或者过期了（${status}）`;
    if (/model/.test(t) && /not.?found|not exist|does not|invalid|不存在|无效|unknown|no such/.test(t)) return '没有这个模型：检查一下模型名（可以点「读取模型列表」挑）';
    if (status === 404) return '地址不对：这个地址下面找不到聊天接口（404）';
    if (status === 402 || /insufficient|余额|balance|quota|credit/.test(t)) return '账户余额不足，或者额度用完了';
    if (status === 429) return '请求太频繁，被接口限流了（429），等一会儿再试';
    if (status >= 500) return `对方服务器出错了（${status}），等会儿再试`;
    return `接口返回错误（${status}）：${String(text || '').replace(/\s+/g, ' ').slice(0, 90)}`;
  }
  async function chat(messages, a = api(), timeout = 120000, opts = {}) {
    const url = endpoint(a.url);
    if (!url) throw new Error('还没填接口地址');
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await send(url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + String(a.key || '').trim() },
        body: JSON.stringify({ model: String(a.model || '').trim(), messages, temperature: opts.temperature ?? 0.2, stream: false }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(explain(res.status, text));
      let j;
      try {
        j = JSON.parse(text);
      } catch (e) {
        throw new Error('接口返回的东西看不懂：这个地址可能不是 OpenAI 格式的接口');
      }
      if (j.error) throw new Error(explain(Number(j.error.code) || 400, JSON.stringify(j.error)));
      let out = j.choices?.[0]?.message?.content ?? j.choices?.[0]?.text;
      if (Array.isArray(out)) out = out.map((x) => (typeof x === 'string' ? x : x?.text || '')).join('');
      if (typeof out !== 'string') throw new Error('接口返回的东西看不懂：没找到回复内容');
      return { text: out, usage: j.usage || null, finish: String(j.choices?.[0]?.finish_reason || '') };
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error(TIMEOUT_MSG);
      throw e;
    } finally {
      clearTimeout(tm);
    }
  }
  async function test(a = api()) {
    const t0 = Date.now();
    try {
      await chat([{ role: 'user', content: '测试连接：只回复「收到」两个字。' }], a, 30000);
      return { ok: true, msg: `连接成功 ✓ · ${String(a.model).trim()} · ${((Date.now() - t0) / 1000).toFixed(1)} 秒`, at: Date.now() };
    } catch (e) {
      return { ok: false, msg: errText(e), at: Date.now() };
    }
  }
  async function models(a = api()) {
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await send(modelsUrl(a.url), { method: 'GET', signal: ctrl.signal, headers: { Authorization: 'Bearer ' + String(a.key || '').trim() } });
      const text = await res.text();
      if (!res.ok) throw new Error(explain(res.status, text));
      const j = JSON.parse(text);
      const list = (j.data || j.models || []).map((x) => (typeof x === 'string' ? x : x.id || x.name)).filter(Boolean);
      return [...new Set(list)].sort();
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error(TIMEOUT_MSG);
      if (e instanceof SyntaxError) throw new Error('这个接口没有提供模型列表，手动填模型名就好');
      throw e;
    } finally {
      clearTimeout(tm);
    }
  }

  // ---------- 每个聊天的判定进度和「长线记忆」（存在本机） ----------
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = P.indexedDB.open('xfw_judge', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('chats', { keyPath: 'k' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => {
      dbp = null;
      rej(r.error || new Error('打不开本机记录'));
    };
  }));
  const memState = new Map();
  async function getState(k) {
    if (memState.has(k)) return memState.get(k);
    let v = null;
    try {
      const db = await open();
      v = await new Promise((res, rej) => {
        const q = db.transaction('chats', 'readonly').objectStore('chats').get(k);
        q.onsuccess = () => res(q.result || null);
        q.onerror = () => rej(q.error);
      });
    } catch (e) { /* 读不到就当新聊天 */ }
    memState.set(k, v);
    return v;
  }
  async function putState(s) {
    memState.set(s.k, s);
    try {
      const db = await open();
      db.transaction('chats', 'readwrite').objectStore('chats').put(s);
    } catch (e) { /* 只在内存里 */ }
  }

  // ---------- 正文：只看 <content> 里的故事，状态栏、思维链、代码块都不要 ----------
  function bodyOf(m) {
    let s = String(m?.mes || '');
    const parts = [...s.matchAll(/<content>([\s\S]*?)<\/content>/gi)].map((x) => x[1]);
    if (parts.length) s = parts.join('\n');
    else if (/<content>/i.test(s)) s = s.split(/<content>/i).pop();
    s = s.replace(/<(think|thinking|reasoning|status\w*|state\w*|details|summary|update\w*|var\w*|options?|choices?|snow|memo)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (s.length > 2600) s = s.slice(0, 1800) + ' …… ' + s.slice(-700);
    return s;
  }
  const hashMsg = (m) => {
    const s = bodyOf(m);
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return h;
  };
  // AI 摘的原句要真的在正文里（允许它略掉一点点）
  function quoteIn(q, text) {
    const T = normQ(text);
    const parts = String(q).split(/[。！？!?…\n]+/).map(normQ).filter((x) => x.length >= 2);
    if (!parts.length) return false;
    let total = 0;
    let found = 0;
    for (const p of parts) {
      total += p.length;
      const half = Math.ceil(p.length / 2);
      if (T.includes(p)) found += p.length;
      else if (p.length >= 10 && (T.includes(p.slice(0, half)) || T.includes(p.slice(-half)))) found += half;
    }
    return found >= total * 0.6;
  }

  const SYS = [
    '你是酒馆聊天的「成就裁判」。你会拿到：候选成就清单、这个聊天之前记下的人物和事件、最近几楼的正文（每楼前面是楼层号和说话人）。',
    '规则：',
    '1. 「你」指玩家在这段故事里扮演的人（标着〔玩家〕的那一方）。看谁做了什么、结果如何；人物的性别、身份、物种和关系以正文为准。说法不同也能算，只有相似台词、没有对应情节就不算。',
    '2. 只判断标着「新」的楼层里发生的事；其余楼层只是参考，里面的事不要报。',
    '3. 同一件事在几楼里反复出现、被人回忆或复述，只报一次；「之前记下的」里已经有的事不要再报。',
    '4. 每个命中都要从正文原样摘 1 到 3 句当证据（能一句就一句，一个字都不要改），写清楚在哪一楼。摘不出原文就不报。',
    '5. 一件事同时符合几个成就，就分别列出来（比如一次小幸运，同时报「小确幸」和「锦鲤附体」）。标着「已点亮」的也照样判断：每次新发生都报一次，用来记次数、留回忆；条件里写着「第一次」的，点亮以后就当成「又发生了一次」来报。',
    '6. key 填这次该按什么去重或分开数：表白者、挽回者、目击者、店名、世界名、案件、哪一件事……写真实身份；用不上就写空字符串。',
    '7. 拿不准就不报，宁缺毋滥。',
    'notes 里记以后判断可能用得上的关键人物、关系和事件（一句话，带楼层）；alias 里列出指向同一个人的不同名字。',
    '只输出 JSON，不要任何别的文字：',
    '{"hits":[{"id":编号,"floor":楼层号,"quote":"原文","key":"","event":"十个字以内概括"}],"notes":[{"floor":楼层号,"text":"……"}],"alias":[["名字A","名字B"]]}',
    '什么都没有就输出 {"hits":[],"notes":[],"alias":[]}',
  ].join('\n');

  function candidates(k, state) {
    const data = Ach.data();
    const u = Ach.unlocked();
    const out = new Map();
    for (const it of data.items) {
      if (it.kind === 'data') continue;
      if (it.id === 11 && (Ach.ev()[11] || []).some((e) => e.k === k)) continue;
      out.set(it.id, { it, got: !!u[it.id] });
    }
    return out;
  }
  function itemLine(it, got, prog, k) {
    const target = parseInt(it.target, 10) || 1;
    const tags = [];
    if (got) tags.push('已点亮');
    if (it.id === 11) tags.push('你和伴侣成婚、婚姻成立时报这一条，后面的楼层由程序数');
    else if (it.id === 110) tags.push('你每次向对方表白或收到表白都报一次，日期和角色卡由程序核对');
    else if (target > 1) {
      const p = prog[it.id];
      let had = '';
      if (p?.keys && p.keys.size) had = '，已记：' + [...p.keys.entries()].slice(0, 8).map(([x, n]) => (n > 1 ? `${x}×${n}` : x)).join('、');
      else if (p?.cur) had = `，已记 ${p.cur} 次`;
      tags.push(`累计 ${it.target}${it.scope && it.scope !== '—' ? '·' + it.scope : ''}${had}`);
    }
    const hint = it.hint ? `｜${it.hint}` : '';
    return `#${it.id} ${it.name}${tags.length ? '〔' + tags.join('；') + '〕' : ''}：${it.cond}${hint}`;
  }
  function parseJson(text) {
    let s = String(text || '').replace(/<think(ing)?>[\s\S]*?<\/think(ing)?>/gi, '').replace(/```(?:json)?/gi, '');
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    s = s.slice(a, b + 1);
    try {
      return JSON.parse(s);
    } catch (e) {
      try {
        return JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));
      } catch (e2) {
        return null;
      }
    }
  }
  function addLog(x) {
    log.unshift({ at: Date.now(), ...x });
    log.length = Math.min(log.length, 20);
    Ach.saveCfg((a) => {
      a.api = a.api || {};
      a.api.lastRun = { at: Date.now(), ok: x.ok, msg: x.msg };
    });
    Stats.touch();
  }
  function mergeAlias(groups, add) {
    const out = groups.map((g) => [...g]);
    for (const g0 of add || []) {
      if (!Array.isArray(g0)) continue;
      const g = g0.map((x) => String(x || '').trim().slice(0, 24)).filter(Boolean);
      if (g.length < 2) continue;
      const hit = out.filter((x) => x.some((n) => g.some((m) => normKey(m) === normKey(n))));
      const merged = [...new Set([...hit.flat(), ...g])];
      for (const h of hit) out.splice(out.indexOf(h), 1);
      out.push(merged.slice(0, 8));
    }
    return out.slice(-30);
  }

  async function run({ force = false } = {}) {
    if (!configured()) throw new Error('还没填好副 API');
    const c = ctx();
    if (c.groupId) return null; // 群聊暂时不判定
    const ch = c.characters?.[c.characterId];
    const chatArr = c.chat;
    const chatId = (typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId) || '';
    if (!ch?.avatar || !Array.isArray(chatArr) || !chatArr.length || !chatId) return null;
    const arr = chatArr.slice();
    const k = ch.avatar + '/' + String(chatId).replace(/\.jsonl$/i, '');
    let lastUser = -1;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i]?.is_user) {
        lastUser = i;
        break;
      }
    }
    if (lastUser < 0) return null; // 一句还没说
    const old = await getState(k);
    const st = old ? { ...old } : { k, last: lastUser - 1, hash: 0, notes: [], alias: [] };
    let s0 = st.last + 1;
    if (st.last >= arr.length) s0 = lastUser; // 消息被删过
    else if (old && st.last >= 0 && st.hash && hashMsg(arr[st.last]) !== st.hash) { // 上次读到的最后一楼换了回复
      s0 = st.last;
      const text = bodyOf(arr[st.last]);
      const u = Ach.unlocked();
      Ach.dropEvidence(k, st.last, (id, e) => !!u[id] || quoteIn(e.q, text));
    }
    const end = arr.length - 1;
    if (s0 > end) return null;
    const rounds = arr.slice(s0).filter((m) => m && !m.is_user && !m.is_system).length;
    if (!force && rounds < every()) return null;
    let skipped = 0;
    if (end - s0 + 1 > 12) {
      skipped = end - 11 - s0;
      s0 = end - 11;
    }
    let from = s0;
    while (from > 0 && end - from + 1 < 5) from--;
    const floors = [];
    for (let i = from; i <= end; i++) {
      const m = arr[i];
      if (!m || m.is_system) continue;
      const text = bodyOf(m);
      if (!text) continue;
      floors.push({ f: i, isNew: i >= s0, user: !!m.is_user, name: m.name || (m.is_user ? c.name1 : ch.name), text, t: parseTs(m.send_date) || Date.now() });
    }
    const endHash = hashMsg(arr[end]);
    const range = `#${s0}–#${end}`;
    if (!floors.some((x) => x.isNew)) {
      await putState({ ...st, last: end, hash: endHash });
      return null;
    }
    await Ach.load();
    const prog = Ach.progress();
    const cands = candidates(k, st);
    const lines = [...cands.values()].map(({ it, got }) => itemLine(it, got, prog, k));
    const memo = [];
    if (st.alias?.length) memo.push('同一个人的不同名字：' + st.alias.map((g) => g.join(' = ')).join('；'));
    for (const n of (st.notes || []).slice(-40)) memo.push(`#${n.f} ${n.text}`);
    const userName = c.name1 || '你';
    const prompt = [
      `玩家扮演：${userName}　角色卡：${ch.name}`,
      `【候选成就】共 ${lines.length} 条`,
      ...lines,
      '',
      '【之前记下的】',
      memo.length ? memo.join('\n') : '（还没有）',
      '',
      `【正文】标「新」的是这次要判断的楼层（${range}）`,
      ...floors.map((x) => `#${x.f}${x.isNew ? '（新）' : ''}〔${x.user ? '玩家·' : ''}${x.name}〕\n${x.text}`),
    ].join('\n');
    const t0 = Date.now();
    let reply;
    try {
      reply = await chat([{ role: 'system', content: SYS }, { role: 'user', content: prompt }]);
    } catch (e) {
      addLog({ ok: false, msg: errText(e), range });
      return null;
    }
    const out = parseJson(reply.text);
    if (!out || !Array.isArray(out.hits || [])) {
      addLog({ ok: false, msg: 'AI 回的不是规定的格式，这几楼下次接着判', range });
      return null;
    }
    const got = [];
    const dropped = [];
    const noted = new Map();
    for (const h of out.hits || []) {
      const id = parseInt(h?.id, 10);
      const it = Ach.item(id);
      if (!it || it.kind === 'data' || !cands.has(id)) continue;
      const q = String(h.quote || '').trim();
      if (!q) continue;
      let fl = floors.find((x) => x.f === parseInt(h.floor, 10));
      if (!fl || !quoteIn(q, fl.text)) fl = floors.find((x) => quoteIn(q, x.text));
      if (!fl) {
        dropped.push(it.name);
        continue;
      }
      if (!fl.isNew) continue; // 补读的前文不算
      const e = { t: fl.t, av: ch.avatar, n: ch.name, k, f: fl.f, q: q.slice(0, 160), key: String(h.key || '').trim().slice(0, 30), e: String(h.event || '').trim().slice(0, 30) };
      if (Ach.addEvidence(id, e)) {
        got.push(id);
        const nk = `${fl.f}|${e.e || it.name}|${e.key}`;
        if (!noted.has(nk)) noted.set(nk, { f: fl.f, head: `${e.e || it.name}${e.key ? '（' + e.key + '）' : ''}`, names: [] });
        noted.get(nk).names.push(it.name);
      }
    }
    for (const n of noted.values()) st.notes = [...(st.notes || []), { f: n.f, text: `${n.head}〔记入：${n.names.join('、')}〕` }];
    for (const n of out.notes || []) {
      const f = parseInt(n?.floor, 10);
      const text = String(n?.text || '').trim().slice(0, 80);
      if (text && f >= s0 && f <= end) st.notes = [...(st.notes || []), { f, text }];
    }
    st.notes = (st.notes || []).slice(-40);
    st.alias = mergeAlias(st.alias || [], out.alias);
    if (out.alias?.length) Ach.saveCfg((a) => { a.alias = { ...(a.alias || {}), [k]: st.alias }; });
    await putState({ ...st, last: end, hash: endHash });
    const names = [...new Set(got)].map((id) => Ach.item(id)?.name).filter(Boolean);
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    addLog({
      ok: true, range, got: [...new Set(got)],
      msg: `${names.length ? '记下：' + names.join('、') : '没有新成就'}${dropped.length ? `（${dropped.length} 条原文对不上，没算）` : ''}${skipped ? `；中间 ${skipped} 楼太多没读` : ''} · ${sec} 秒`,
    });
    await Ach.evaluate();
    return got;
  }
  function go(opts) {
    if (busy) {
      again = true;
      return busy;
    }
    busy = run(opts).catch((e) => {
      addLog({ ok: false, msg: errText(e) });
      return null;
    }).finally(() => {
      busy = null;
      if (again) {
        again = false;
        setTimeout(() => go(), 1000);
      }
    });
    return busy;
  }
  // 角色回复完（不是开场白）过两秒判一次；正在判的时候又来新回复，判完接着判
  function kick(type) {
    if (type === 'first_message' || !enabled()) return;
    clearTimeout(timer);
    timer = setTimeout(() => go(), 2000);
  }
  async function notesFor(name) {
    let all = [...memState.values()].filter(Boolean);
    try {
      const db = await open();
      all = await new Promise((res, rej) => {
        const q = db.transaction('chats', 'readonly').objectStore('chats').getAll();
        q.onsuccess = () => res(q.result || []);
        q.onerror = () => rej(q.error);
      });
    } catch (e) { /* 只看内存里的 */ }
    const out = [];
    for (const st of all) {
      for (const n of st.notes || []) {
        const m = String(n.text || '').match(/^(.*)〔记入：(.*)〕$/);
        if (m && m[2].split('、').includes(name)) out.push({ k: st.k, f: n.f, text: m[1] });
      }
    }
    return out;
  }
  return { kick, go, test, models, endpoint, configured, enabled, every, chat, log: () => log, busy: () => !!busy, bodyOf, notesFor, SMART_FEATS, smartUse, useSmart, apiFor, configuredFor, missFor };
})();

// ---------- 解锁提示音：直接借柏宝箱自带的那几段（文件在它自己的文件夹里），也能选自己的音频 ----------
const BB_SOUNDS = [
  ['果壳铃.mp3', '果壳铃'], ['星露谷-钓鱼上钩.mp3', '星露谷 · 钓鱼上钩'], ['星露谷-成就.mp3', '星露谷 · 成就'],
  ['宝可梦-治疗.mp3', '宝可梦 · 治疗'], ['宝可梦-摘果子.mp3', '宝可梦 · 摘果子'], ['塞尔达-获取.mp3', '塞尔达 · 获取'],
  ['塞尔达-完成.mp3', '塞尔达 · 完成'], ['Q弹气泡.mp3', 'Q弹气泡'], ['LINE-扬琴.mp3', 'LINE · 扬琴'],
];
const SND_DEFAULT = { sndLow: 'bb:果壳铃.mp3', sndHigh: 'bb:塞尔达-获取.mp3' };
const Sfx = (() => {
  const AC = P.AudioContext || P.webkitAudioContext;
  let ac = null;
  let idle = 0;
  const on = () => Ach.cfg().sound !== false && Ach.cfg().pop !== false;
  // 普通 · 稀有 用一个声音，史诗 · 传说 用一个声音
  const slotOf = (rar) => (rar >= 3 ? 'sndHigh' : 'sndLow');
  const soundOf = (rar) => {
    const v = Ach.cfg()[slotOf(rar)];
    return v && (v.startsWith('bb:') || v === 'custom') ? v : SND_DEFAULT[slotOf(rar)];
  };
  function get() {
    if (!AC) return null;
    if (!ac) {
      try {
        ac = new AC();
      } catch (e) {
        return null;
      }
    }
    return ac;
  }
  // 不用的时候让声音设备歇着，省电
  const sleepLater = (ms) => {
    clearTimeout(idle);
    idle = setTimeout(() => ac?.state === 'running' && ac.suspend().catch(() => {}), ms);
  };
  // iPhone 要先在一次点按里把声音「叫醒」一次，之后才能自己出声：随便点一下屏幕就行
  function arm() {
    const wake = () => {
      if (!on()) return;
      const a = get();
      if (!a) return;
      if (a.state !== 'running') a.resume().catch(() => {});
      if (!wake.done) {
        try {
          const src = a.createBufferSource();
          src.buffer = a.createBuffer(1, 1, 22050);
          src.connect(a.destination);
          src.start(0);
          wake.done = true;
        } catch (e) { /* 下次再试 */ }
      }
      sleepLater(30000);
    };
    for (const t of ['pointerdown', 'touchend', 'keydown']) doc.addEventListener(t, wake, { capture: true, passive: true });
  }
  // 找柏宝箱装在哪个文件夹
  let bbBase;
  async function baibai() {
    if (bbBase !== undefined) return bbBase;
    const folders = new Set();
    const add = (u) => {
      const m = String(u || '').match(/^(.*\/scripts\/extensions\/third-party\/[^/?#]+\/)/);
      if (m) folders.add(m[1]);
    };
    try {
      for (const e of P.performance.getEntriesByType('resource')) add(e.name);
    } catch (e) { /* 没有就算了 */ }
    for (const sc of doc.querySelectorAll('script[src]')) add(sc.src);
    add(new URL('scripts/extensions/third-party/ST-BaiBai-Tools/', doc.baseURI).href);
    folders.delete(EXT_URL);
    for (const f of folders) {
      try {
        const r = await P.fetch(f + 'manifest.json', { cache: 'no-cache' });
        if (!r.ok) continue;
        const j = await r.json();
        if (String(j.display_name || '').includes('柏宝箱')) return (bbBase = f);
      } catch (e) { /* 下一个 */ }
    }
    return (bbBase = null);
  }
  const bufs = new Map();
  async function bufferOf(key, a) {
    if (bufs.has(key)) return bufs.get(key);
    let ab;
    if (key === 'custom') {
      const rec = await IDB.get('sfx:custom');
      if (!rec?.data) throw new Error('还没选自己的音频文件');
      ab = rec.data.slice(0);
    } else {
      const base = await baibai();
      if (!base) throw new Error('没找到柏宝箱，用不了它的音频');
      const r = await P.fetch(base + 'video/' + encodeURIComponent(key.slice(3)));
      if (!r.ok) throw new Error('柏宝箱里没找到这段音频');
      ab = await r.arrayBuffer();
    }
    const buf = await new Promise((res, rej) => {
      const p = a.decodeAudioData(ab, res, () => rej(new Error('这个音频解不开，换一个格式试试（mp3、m4a、wav 都行）')));
      if (p && p.catch) p.catch(() => {});
    });
    bufs.set(key, buf);
    return buf;
  }
  async function play(rar, { force = false, vol, sound } = {}) {
    if (!force && !on()) return;
    const a = get();
    if (!a) return;
    const v = (vol ?? Ach.cfg().vol ?? 60) / 100;
    if (v <= 0) return;
    try {
      if (a.state !== 'running') await a.resume();
    } catch (e) {
      return;
    }
    try {
      const buf = await bufferOf(sound || soundOf(rar), a);
      const src = a.createBufferSource();
      const g = a.createGain();
      src.buffer = buf;
      g.gain.value = v;
      src.connect(g);
      g.connect(a.destination);
      src.start(a.currentTime + 0.02);
      sleepLater((buf.duration + 1.5) * 1000);
    } catch (e) {
      if (force) toast('warning', errText(e));
    }
  }
  async function setCustom(file) {
    if (!file) return null;
    if (file.size > 3 * 1024 * 1024) throw new Error('音频太大了，挑 3 MB 以内的');
    const data = await file.arrayBuffer();
    const a = get();
    if (a) await new Promise((res, rej) => {
      const p = a.decodeAudioData(data.slice(0), res, () => rej(new Error('这个音频解不开，换一个格式试试（mp3、m4a、wav 都行）')));
      if (p && p.catch) p.catch(() => {});
    });
    await IDB.set('sfx:custom', { name: file.name, type: file.type, data });
    bufs.delete('custom');
    return file.name;
  }
  return { arm, play, baibai, setCustom, customName: async () => (await IDB.get('sfx:custom').catch(() => null))?.name || '', slotOf, soundOf };
})();

// 打开手账那一页。给了 back 就是从别处跳进来的：底栏还亮着原来那个，左上角有「返回」
async function openCompanion(opts = {}) {
  if (!overlay) await openPanel();
  if (!overlay) return;
  const nav = opts.back ? Hub.nav : 'diary';
  selectTab('diary', nav);
  Hub.mounted.diary = true;
  Hub.jumped.diary = !!opts.back;
  await renderSafe('diary', Hub.panes.diary, (pane) => Comp.mount(pane, opts.back || null, opts));
}

// ==========================================================
//  手账页：手账 / 成就 / 角色 / 报告
// ==========================================================
const Comp = (() => {
  const ui = { view: 'journal', rep: 'month', anchor: null, pick: null, roleSort: 'time', achFilter: 'all', achAll: false, pack: null, rar: null, panel: null };
  const ACC = 'var(--SmartThemeQuoteColor, #c8885a)';
  const BD = 'var(--SmartThemeBorderColor, #666)';
  const ON_ACC = 'var(--wbm-on-accent, #fff)';

  const box = (children, col = true, extra = {}) =>
    el('div', { className: 'xfw-boxrow xfw-compbox', style: { ...(col ? { flexDirection: 'column', alignItems: 'stretch' } : {}), gap: '8px', ...extra } }, children);
  const statChip = (t) => el('span', { className: 'xfw-statchip', textContent: t, style: { fontSize: '0.75em', padding: '2px 8px', borderRadius: '999px', border: `1px dashed ${BD}`, whiteSpace: 'nowrap' } });
  const chipRow = (list) => el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, list.filter(Boolean).map(statChip));
  const note = (t, extra = {}) => el('div', { textContent: t, style: { fontSize: '0.75em', opacity: '0.6', textAlign: 'center', ...extra } });

  function segCtl(items, on, pick, small) {
    return Feel.seg(el('div', {
      className: 'xfw-seg' + (small ? ' small' : ''),
      style: { display: 'flex', gap: '4px', padding: '3px', borderRadius: '999px', border: `1px solid ${BD}`, flexShrink: '0', background: 'rgba(127, 127, 127, 0.08)' },
    }, items.map(([k, label]) => el('span', {
      className: 'xfw-segitem' + (k === on ? ' on' : ''), textContent: label,
      onclick: () => k !== on && pick(k),
      style: {
        flex: '1', textAlign: 'center', padding: small ? '3px 0' : '5px 0', borderRadius: '999px', fontSize: small ? '0.8em' : '0.92em',
        cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap',
        ...(k === on ? { background: ACC, color: ON_ACC, fontWeight: 'bold' } : { opacity: '0.75' }),
      },
    }))), items.map((x) => x[1]).join('|'));
  }
  function durNode(ms, size = '1.5em') {
    const h = Math.floor(ms / HOUR);
    const m = Math.floor((ms % HOUR) / 60000);
    const unit = (t) => el('small', { textContent: t, style: { fontSize: '0.58em', fontWeight: 'normal' } });
    return el('div', { className: 'xfw-bignum', style: { fontSize: size, fontWeight: 'bold', lineHeight: '1.25' } },
      h ? [String(h), unit(' 小时 '), String(m), unit(' 分')] : [String(m), unit(' 分')]);
  }
  function headline(pre, ms, right, rightSub, accent = true) {
    return el('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '8px' } }, [
      el('div', { style: { flex: '1', minWidth: '0' } }, [el('div', { textContent: pre, style: { fontSize: '0.78em', opacity: '0.65' } }), durNode(ms)]),
      right != null ? el('div', { style: { textAlign: 'right', flexShrink: '0' } }, [
        el('div', { textContent: right, style: { fontSize: '1.1em', fontWeight: 'bold', ...(accent ? { color: ACC } : {}) } }),
        el('div', { textContent: rightSub, style: { fontSize: '0.78em', opacity: '0.65' } }),
      ]) : null,
    ]);
  }
  function bars(vals, labels, { hi = null, sel = null, h = 70, pick = null } = {}) {
    const mx = Math.max(...vals, 1);
    return el('div', { className: 'xfw-bars', style: { display: 'flex', alignItems: 'flex-end', gap: '1px', height: `${h + 14}px` } }, vals.map((v, i) => {
      const strong = i === hi || i === sel;
      return el('div', {
        onclick: pick ? () => pick(i) : null,
        style: { flex: '1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', minWidth: '0', height: '100%', cursor: pick ? 'pointer' : 'default' },
      }, [
        el('div', {
          className: 'xfw-bar' + (strong ? ' on' : ''),
          style: { width: '70%', maxWidth: '12px', height: `${Math.max(3, (v / mx) * h)}px`, borderRadius: '3px', background: ACC,
            opacity: v <= 0 ? '0.18' : strong ? '1' : String(0.35 + (0.45 * v) / mx), outline: i === sel ? `1.5px solid ${ACC}` : 'none', outlineOffset: '1px' },
        }),
        el('div', { textContent: labels[i] || '', style: { fontSize: '9px', height: '11px', lineHeight: '11px', opacity: strong ? '1' : '0.5', fontWeight: strong ? 'bold' : 'normal', whiteSpace: 'nowrap' } }),
      ]);
    }));
  }
  function face(av, size, round) {
    const has = (ctx().characters || []).some((x) => x && x.avatar === av);
    const node = has ? img(Cards.thumbUrl('avatar', av), size)
      : el('div', { textContent: (charName(av) || '?').slice(0, 1), style: { width: size, height: size, borderRadius: '10px', flexShrink: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${BD}`, opacity: '0.7' } });
    if (round) node.style.borderRadius = '50%';
    return node;
  }
  function topList(rows) {
    const mx = Math.max(...rows.map((r) => r.v), 1);
    return rows.map((r, i) => el('div', {
      className: 'xfw-toprow', onclick: r.go || null,
      style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: r.go ? 'pointer' : 'default' },
    }, [
      el('span', { textContent: i < 3 ? ['🥇', '🥈', '🥉'][i] : String(i + 1), style: { width: '18px', textAlign: 'center', flexShrink: '0', fontSize: '0.85em' } }),
      face(r.av, '34px'),
      el('div', { style: { flex: '1', minWidth: '0' } }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '6px' } }, [
          el('b', { textContent: charName(r.av) || '（已删除的卡）', style: { fontSize: '0.9em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }),
          el('span', { textContent: r.sub, style: { fontSize: '0.8em', opacity: '0.75', whiteSpace: 'nowrap' } }),
        ]),
        el('div', { style: { height: '6px', borderRadius: '3px', background: 'rgba(127, 127, 127, 0.18)', marginTop: '4px' } }, [
          el('div', { className: 'xfw-meter', style: { width: `${Math.max(3, (r.v / mx) * 100)}%`, height: '100%', borderRadius: '3px', background: ACC, opacity: '0.75' } }),
        ]),
      ]),
    ]));
  }
  const facts = (items) => items.map(([e, t]) => el('div', { style: { display: 'flex', gap: '8px', fontSize: '0.85em', lineHeight: '1.5' } }, [el('span', { textContent: e }), el('span', { textContent: t, style: { flex: '1' } })]));
  // ‹ 日期 ›；不在今天（本月 / 今年）时，右边多一个「回到今天」一下跳回来
  function period(label, prev, next, home, homeLabel) {
    const arrow = (t, fn) => el('span', { textContent: t, onclick: fn || null, style: { padding: '2px 12px', cursor: fn ? 'pointer' : 'default', opacity: fn ? '0.8' : '0.2', fontSize: '1.1em' } });
    return el('div', { className: 'xfw-period', style: { position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '0.92em', minHeight: '1.8em' } }, [
      arrow('‹', prev), el('b', { textContent: label }), arrow('›', next),
      home ? el('span', {
        className: 'xfw-today', textContent: homeLabel, onclick: home,
        style: { position: 'absolute', right: '0', top: '50%', transform: 'translateY(-50%)', fontSize: '0.78em', padding: '2px 9px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
          border: `1px solid ${ACC}`, color: ACC },
      }) : null,
    ]);
  }
  const goToday = (rerender) => () => {
    ui.anchor = dayNo(Date.now());
    ui.pick = null;
    rerender();
  };
  const unlockedIn = (a, b) => Object.entries(Ach.unlocked()).filter(([, r]) => r[0] >= a && r[0] < b).sort((x, y) => x[1][0] - y[1][0]);
  const byTime = (u, a, b) => (C) => clip(C.union, a, b);
  const jumpRole = (av) => () => openRole(av);
  const hasCard = (av) => (ctx().characters || []).some((x) => x && x.avatar === av);

  // ---------- 报告 ----------
  function reportDay(body, A, d, rerender) {
    const today = dayNo(Date.now());
    const a = dayStart(d);
    const b = dayStart(d + 1);
    const D = A.days.get(d);
    const isToday = d === today;
    const got = unlockedIn(a, b);
    const dt = dayDate(d);
    body.append(period(`${fmtDay(d)} · 周${WEEK[dt.getDay()]}`, () => { ui.anchor = d - 1; rerender(); }, d < today ? () => { ui.anchor = d + 1; rerender(); } : null,
      d !== today ? goToday(rerender) : null, '今天'));
    body.append(box([
      headline(isToday ? '今天陪你' : '这天陪你', clip(A.union, a, b), String(D ? D.n : 0), '条消息', false),
      chipRow([`聊了 ${D ? D.ch.size : 0} 位`, D ? `最高到 ${fmtNum(D.floor)} 楼` : null, got.length ? `解锁 ${got.length} 个成就` : null]),
    ]));
    const hours = [];
    for (let h = 0; h < 24; h++) hours.push(clip(A.union, a + h * HOUR, a + (h + 1) * HOUR) / 60000);
    const peak = hours.indexOf(Math.max(...hours));
    body.append(block('什么时候在聊', [box([bars(hours, hours.map((_, h) => (h % 6 === 0 ? String(h) : '')), { hi: isToday ? new Date().getHours() : hours[peak] > 0 ? peak : null, h: 64 })])]));
    const who = D ? [...D.ch.entries()].map(([av, x]) => {
      const C = A.chars.get(av);
      const ms = C ? clip(C.union, a, b) : 0;
      return { av, v: ms || 0.01, sub: `${fmtHours(ms)} · ${x.n} 条`, go: jumpRole(av) };
    }).sort((p, q) => q.v - p.v) : [];
    body.append(block(isToday ? '今天陪你的' : '这天陪你的', [box(who.length ? topList(who.slice(0, 8)) : [note('这天没有聊天', { padding: '6px 0' })])]));
    body.append(block(isToday ? '今天解锁' : '这天解锁', [box(got.length ? [unlockList(got)] : [note('这天没有点亮新成就', { padding: '6px 0' })])]));
  }
  function unlockList(list) {
    return el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 8px' } }, list.map(([id, r]) => {
      const it = Ach.item(id);
      if (!it) return null;
      return el('div', { onclick: () => openAchDetail(+id), style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: '0', cursor: 'pointer' } }, [
        badgeEl(it, { got: true, size: '36px' }),
        el('div', { style: { minWidth: '0' } }, [
          el('b', { textContent: it.name, style: { fontSize: '0.85em', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }),
          el('div', { textContent: `${RAR_NAME[it.rar]}${r[2] ? ' · ' + r[2] : ''}`, style: { fontSize: '0.72em', opacity: '0.65', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }),
        ]),
      ]);
    }));
  }
  function reportMonth(body, A, anchor, rerender) {
    const today = dayNo(Date.now());
    const dt = dayDate(anchor);
    const y = dt.getFullYear();
    const mo = dt.getMonth();
    const d0 = dayOf(y, mo, 1);
    const nd = new Date(y, mo + 1, 0).getDate();
    const a = dayStart(d0);
    const b = dayStart(d0 + nd);
    const isCur = today >= d0 && today < d0 + nd;
    body.append(period(`${y} 年 ${mo + 1} 月`, () => { ui.anchor = dayOf(y, mo - 1, 1); ui.pick = null; rerender(); },
      d0 + nd <= today ? () => { ui.anchor = dayOf(y, mo + 1, 1); ui.pick = null; rerender(); } : null,
      isCur ? null : goToday(rerender), '本月'));
    const vals = [];
    let active = 0;
    let msgs = 0;
    for (let i = 0; i < nd; i++) {
      vals.push(clip(A.union, dayStart(d0 + i), dayStart(d0 + i + 1)) / 60000);
      const D = A.days.get(d0 + i);
      if (D) {
        active++;
        msgs += D.n;
      }
    }
    const chars = [...A.chars.values()];
    const fresh = chars.filter((C) => C.first >= a && C.first < b).length;
    body.append(box([
      headline(isCur ? '本月陪你' : '这个月陪你', clip(A.union, a, b), `🔥 ${isCur ? streakNow(A) : bestStreak(A, d0, d0 + nd - 1)}`, isCur ? '连续天数' : '最长连续'),
      chipRow([`聊了 ${active} 天`, fmtCount(msgs, '条消息'), fresh ? `新认识 ${fresh} 位` : null]),
    ]));
    const labels = vals.map((_, i) => (i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : ''));
    const hi = isCur ? today - d0 : null;
    if (hi != null) labels[hi] = String(hi + 1);
    const pickLine = el('div', { style: { fontSize: '0.78em', textAlign: 'center', minHeight: '1.2em' } });
    if (ui.pick != null && ui.pick < nd) {
      const pd = d0 + ui.pick;
      const D = A.days.get(pd);
      const pa = dayStart(pd);
      const pb = dayStart(pd + 1);
      const who = D ? [...D.ch.keys()].map((av) => [av, clip(A.chars.get(av)?.union || [], pa, pb)]).sort((p, q) => q[1] - p[1]) : [];
      pickLine.append(
        el('b', { textContent: `${mo + 1} 月 ${ui.pick + 1} 日` }),
        D ? `：${who.slice(0, 4).map(([av, ms]) => `${charName(av) || '？'} ${fmtHours(ms)}`).join('、')}${who.length > 4 ? ` 等 ${who.length} 位` : ''} ` : '：这天没聊 ',
        D ? linkText('看日报 ›', () => { ui.rep = 'day'; ui.anchor = pd; ui.pick = null; rerender(); }) : '',
      );
    } else pickLine.append(el('span', { textContent: '点柱子看那一天聊了谁', style: { opacity: '0.6' } }));
    body.append(block('每天陪了多久', [box([bars(vals, labels, { hi, sel: ui.pick, h: 72, pick: (i) => { ui.pick = ui.pick === i ? null : i; rerender(true); } }), pickLine])]));
    const top = chars.map((C) => {
      const ms = clip(C.union, a, b);
      let dn = 0;
      for (const d of C.days) if (d >= d0 && d < d0 + nd) dn++;
      return { av: C.av, v: ms, dn };
    }).filter((x) => x.dn).sort((p, q) => q.v - p.v || q.dn - p.dn).slice(0, 3);
    body.append(block(isCur ? '本月最常陪伴' : '这个月最常陪伴', [box(top.length
      ? topList(top.map((x) => ({ ...x, v: x.v || 0.01, sub: `${fmtHours(x.v)} · ${x.dn} 天`, go: jumpRole(x.av) })))
      : [note('这个月没有聊天', { padding: '6px 0' })])], linkText('全部角色 ›', () => { ui.view = 'roles'; rerender(); })));
    const found = discoveries(A, d0, d0 + nd);
    if (found.length) body.append(block('小发现', [box(facts(found))]));
  }
  function discoveries(A, from, to) {
    const out = [];
    // 最晚的一次：凌晨 0–5 点算前一天的「很晚」
    let late = null;
    const order = [5, 4, 3, 2, 1, 0, 23, 22, 21, 20, 19, 18];
    for (let d = from; d < to; d++) {
      const D = A.days.get(d);
      if (!D) continue;
      for (let i = 0; i < order.length; i++) {
        const x = D.hl[order[i]];
        if (!x) continue;
        const score = (order.length - i) * 100000 + (x.t - dayStart(d)) / 60000 % 60;
        if (!late || score > late.score) late = { ...x, score, d };
        break;
      }
    }
    if (late) out.push(['🌙', `最晚的一次：${fmtDay(late.d)}${clockWord(late.t)}，还在和${charName(late.av) || '他'}说话`]);
    const a = dayStart(from);
    const b = dayStart(to);
    let long = null;
    for (const r of A.runs) if (r.s >= a && r.s < b && (!long || r.e - r.s > long.e - long.s)) long = r;
    if (long && long.e - long.s >= 10 * 60000) out.push(['⏳', `最长一口气：和${charName(long.av) || '他'}连续聊了 ${fmtDur(long.e - long.s)}（${fmtDay(dayNo(long.s))}）`]);
    const hours = new Array(24).fill(0);
    for (let d = from; d < to; d++) {
      if (!A.days.has(d)) continue;
      const s = dayStart(d);
      for (let h = 0; h < 24; h++) hours[h] += clip(A.union, s + h * HOUR, s + (h + 1) * HOUR);
    }
    let bh = 0;
    let bv = 0;
    for (let h = 0; h < 24; h++) {
      const v = hours[h] + hours[(h + 1) % 24] + hours[(h + 2) % 24];
      if (v > bv) {
        bv = v;
        bh = h;
      }
    }
    if (bv >= 20 * 60000) out.push(['🕰', `最常出没：${hourWord(bh)}到${hourWord(bh + 3)}`]);
    return out;
  }
  function reportYear(body, A, anchor, rerender) {
    const today = dayNo(Date.now());
    const y = dayDate(anchor).getFullYear();
    const d0 = dayOf(y, 0, 1);
    const nd = dayOf(y + 1, 0, 1) - d0;
    const a = dayStart(d0);
    const b = dayStart(d0 + nd);
    const isCur = today >= d0 && today < d0 + nd;
    body.append(period(`${y} 年`, () => { ui.anchor = dayOf(y - 1, 0, 1); rerender(); }, d0 + nd <= today ? () => { ui.anchor = dayOf(y + 1, 0, 1); rerender(); } : null,
      isCur ? null : goToday(rerender), '今年'));
    let active = 0;
    let msgs = 0;
    const perDay = [];
    for (let i = 0; i < nd; i++) {
      const D = A.days.get(d0 + i);
      if (D) {
        active++;
        msgs += D.n;
      }
      perDay.push(D ? clip(A.union, dayStart(d0 + i), dayStart(d0 + i + 1)) : 0);
    }
    const chars = [...A.chars.values()];
    const fresh = chars.filter((C) => C.first >= a && C.first < b).length;
    body.append(box([
      headline(isCur ? '今年陪你' : '这一年陪你', clip(A.union, a, b), String(active), '天'),
      chipRow([fmtCount(msgs, '条消息'), fresh ? `认识 ${fresh} 位` : null, `最长连续 ${bestStreak(A, d0, d0 + nd - 1)} 天`]),
    ]));
    // 热力图：一列一周（周一在上）
    const lead = (dayDate(d0).getDay() + 6) % 7;
    const cells = [];
    for (let i = -lead; i < nd; i++) {
      if (i < 0) {
        cells.push(el('div', { style: { aspectRatio: '1' } }));
        continue;
      }
      const v = perDay[i] / 60000;
      const lv = v <= 0 ? 0 : v < 15 ? 1 : v < 60 ? 2 : v < 180 ? 3 : 4;
      const d = d0 + i;
      cells.push(el('div', {
        className: 'xfw-heat l' + lv, title: fmtDay(d),
        onclick: v > 0 ? () => { ui.rep = 'day'; ui.anchor = d; rerender(); } : null,
        style: { aspectRatio: '1', borderRadius: '1.5px', background: lv ? ACC : 'rgba(127, 127, 127, 0.16)', opacity: lv ? String([0, 0.3, 0.5, 0.75, 1][lv]) : '1',
          outline: d === today ? `1px solid ${ACC}` : 'none', cursor: v > 0 ? 'pointer' : 'default' },
      }));
    }
    const heat = el('div', { className: 'xfw-heatmap', style: { display: 'grid', gridTemplateRows: 'repeat(7, auto)', gridAutoFlow: 'column', gridAutoColumns: 'minmax(0, 1fr)', gap: '1px' } }, cells);
    const ml = el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '9px', opacity: '0.5', padding: '0 2px' } }, ['1 月', '4 月', '7 月', '10 月', '12 月'].map((t) => el('span', { textContent: t })));
    body.append(block('每一天', [box([heat, ml, note('颜色越深，那天聊得越久；点一格看那天的日报')])]));
    const mv = [];
    for (let m = 0; m < 12; m++) mv.push(clip(A.union, dayStart(dayOf(y, m, 1)), dayStart(dayOf(y, m + 1, 1))) / HOUR);
    body.append(block('每个月', [box([bars(mv, mv.map((_, m) => String(m + 1)), { hi: isCur ? new Date().getMonth() : null, h: 60, pick: (m) => { ui.rep = 'month'; ui.anchor = dayOf(y, m, 1); ui.pick = null; rerender(); } }), note('点柱子看那个月的月报')])]));
    let bestC = null;
    let bestMs = 0;
    for (const C of chars) {
      const ms = clip(C.union, a, b);
      if (ms > bestMs) {
        bestMs = ms;
        bestC = C;
      }
    }
    if (bestC) {
      const known = today - dayNo(bestC.first) + 1;
      body.append(block(isCur ? '年度最佳搭档' : '那一年的最佳搭档', [box([el('div', { onclick: jumpRole(bestC.av), style: { display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' } }, [
        face(bestC.av, '52px', true),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('b', { textContent: charName(bestC.av) }),
          el('div', { textContent: `陪了你 ${fmtHours(bestMs)} · 认识 ${known} 天 · 最高 ${fmtNum(bestC.floor)} 楼`, style: { fontSize: '0.8em', opacity: '0.75', marginTop: '2px' } }),
          el('div', { textContent: `你们第一次说话是 ${fmtDay(dayNo(bestC.first), true)}`, style: { fontSize: '0.78em', opacity: '0.6', marginTop: '2px' } }),
        ]),
      ])], false)]));
    }
  }
  function viewReport(body, A, rerender) {
    body.append(segCtl([['day', '日报'], ['month', '月报'], ['year', '年报']], ui.rep, (k) => { ui.rep = k; ui.pick = null; rerender(); }, true));
    if (!A.sortedDays.length) return body.append(emptyNote());
    const today = dayNo(Date.now());
    if (ui.anchor == null || ui.anchor > today) ui.anchor = today;
    if (ui.rep === 'day') reportDay(body, A, ui.anchor, rerender);
    else if (ui.rep === 'year') reportYear(body, A, ui.anchor, rerender);
    else reportMonth(body, A, ui.anchor, rerender);
  }
  const emptyNote = () => box([note('还没有聊天记录。去和他说说话，回来这里就有东西看啦～', { padding: '14px 0', fontSize: '0.85em' })]);

  // ---------- 角色 ----------
  function viewRoles(body, A, rerender) {
    const today = dayNo(Date.now());
    const list = [...A.chars.values()];
    const key = { time: (C) => C.ms, days: (C) => C.days.size, floor: (C) => C.floor, recent: (C) => C.last }[ui.roleSort] || ((C) => C.ms);
    list.sort((p, q) => key(q) - key(p) || q.last - p.last);
    body.append(el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
      el('span', { textContent: `${list.length} 位 · 按`, style: { fontSize: '0.8em', opacity: '0.65', flexShrink: '0' } }),
      el('div', { style: { flex: '1', minWidth: '0' } }, [segCtl([['time', '时长'], ['days', '天数'], ['floor', '楼层'], ['recent', '最近']], ui.roleSort, (k) => { ui.roleSort = k; rerender(); }, true)]),
    ]));
    if (!list.length) return body.append(emptyNote());
    for (const C of list) {
      const right = ui.roleSort === 'recent' ? Cards.ago(C.last) : ui.roleSort === 'floor' ? `${fmtNum(C.floor)} 楼` : ui.roleSort === 'days' ? `${C.days.size} 天` : fmtHours(C.ms);
      const sub2 = ui.roleSort === 'floor' ? fmtHours(C.ms) : `最高 ${fmtNum(C.floor)} 楼`;
      const row = box([
        face(C.av, '44px'),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('b', { textContent: charName(C.av) || '（已删除的卡）', style: { fontSize: '0.95em', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }),
          el('div', { textContent: `认识 ${today - dayNo(C.first) + 1} 天 · 聊了 ${C.days.size} 天`, style: { fontSize: '0.75em', opacity: '0.65', marginTop: '2px' } }),
        ]),
        el('div', { style: { textAlign: 'right', flexShrink: '0' } }, [
          el('b', { textContent: right, style: { color: ACC } }),
          el('div', { textContent: sub2, style: { fontSize: '0.72em', opacity: '0.6' } }),
        ]),
      ], false, { alignItems: 'center', gap: '10px', cursor: jumpRole(C.av) ? 'pointer' : 'default' });
      row.onclick = jumpRole(C.av);
      body.append(row);
    }
  }

  // ---------- 成就 ----------
  const showSecret = () => !!Ach.cfg().showHidden;
  const unitOf = (it) => String(it.target || '').replace(/^.*?\d[\d,.]*\s*/, '').trim();
  function cell(it, u, size) {
    const got = !!u[it.id];
    const secret = !got && it.hidden && !showSecret();
    const p = Ach.progress()[it.id];
    const cnt = !got && !secret && p && p.max > 1 && p.cur > 0 ? `${fmtNum(p.cur)}/${fmtNum(p.max)}` : '';
    return el('div', { className: 'xfw-achcell' + (got ? ' got' : ''), onclick: () => openAchDetail(it.id), style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px', minWidth: '0', cursor: 'pointer' } }, [
      badgeEl(it, { got, size, secret }),
      el('div', { textContent: secret ? '？？？' : it.name, style: { fontSize: '11.5px', textAlign: 'center', lineHeight: '1.25', opacity: got ? '1' : '0.72', width: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
      el('div', { textContent: cnt || RAR_NAME[it.rar], style: { fontSize: '9.5px', color: RAR_COLOR[it.rar], fontWeight: 'bold', marginTop: '-3px' } }),
    ]);
  }
  function achOrder(items, u, prog) {
    const ratio = (it) => {
      const p = prog[it.id];
      return p && p.max ? p.cur / p.max : 0;
    };
    return items.slice().sort((a, b) => {
      const ga = u[a.id];
      const gb = u[b.id];
      if (ga && gb) return gb[0] - ga[0];
      if (ga || gb) return ga ? -1 : 1;
      return ratio(b) - ratio(a) || a.rar - b.rar || a.id - b.id;
    });
  }
  function viewAch(body, A, rerender) {
    const data = Ach.data();
    if (!data) return body.append(box([note('成就清单没读到，等一下再点进来试试', { padding: '10px 0' })]));
    const u = Ach.unlocked();
    const prog = Ach.progress();
    const total = data.items.length;
    const nGot = data.items.filter((it) => u[it.id]).length;
    const toggle = el('input', { type: 'checkbox', checked: showSecret(), style: { margin: '0' }, onchange: (e) => { Ach.saveCfg((a) => { a.showHidden = e.target.checked; }); rerender(true); } });
    const legend = el('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } }, [1, 2, 3, 4].map((r) =>
      el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.72em' } }, [el('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: RAR_COLOR[r] } }), RAR_NAME[r]])));
    const nAI = data.items.filter((it) => it.kind !== 'data').length;
    body.append(box([
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
        el('div', { style: { flex: '1' } }, [
          el('div', { textContent: '已解锁', style: { fontSize: '0.78em', opacity: '0.65' } }),
          el('div', { style: { fontSize: '1.4em', fontWeight: 'bold' } }, [String(nGot), el('small', { textContent: ` / ${total}`, style: { fontSize: '0.6em', opacity: '0.6' } })]),
        ]),
        el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8em', cursor: 'pointer' } }, [toggle, '显示隐藏条件']),
      ]),
      el('div', { style: { height: '7px', borderRadius: '4px', background: 'rgba(127, 127, 127, 0.18)' } }, [el('div', { className: 'xfw-meter', style: { width: `${(nGot / total) * 100}%`, minWidth: nGot ? '4px' : '0', height: '100%', borderRadius: '4px', background: ACC } })]),
      legend,
      el('div', { style: { fontSize: '0.72em', lineHeight: '1.45' } }, [
        el('span', { style: { opacity: '0.6' }, textContent: !Judge.configured()
          ? `看聊天记录就能算的 ${total - nAI} 个已经在算了；剧情类的 ${nAI} 个要靠副 API 读剧情来判断，填好以后才会开始点亮。`
          : Judge.enabled() ? `剧情类的 ${nAI} 个由副 API 在聊天时判断（${Judge.every() === 1 ? '每轮' : `每 ${Judge.every()} 轮`}一次）。`
            : `剧情类的 ${nAI} 个：副 API 判定现在关着。` }),
        ' ', linkText(Judge.configured() ? '副 API 设置 ›' : '去设置副 API ›', () => openApiPage()),
      ]),
    ]));
    const pack = ui.pack;
    const rar = ui.rar;
    body.append(segCtl([['all', '全部'], ['got', '已解锁'], ['locked', '未解锁']], ui.achFilter, (k) => { ui.achFilter = k; ui.achAll = false; rerender(true); }, true));
    let items = data.items;
    if (pack != null) items = items.filter((it) => it.pack === pack);
    if (rar) items = items.filter((it) => it.rar === rar);
    if (ui.achFilter === 'got') items = items.filter((it) => u[it.id]);
    if (ui.achFilter === 'locked') items = items.filter((it) => !u[it.id]);
    items = achOrder(items, u, prog);
    const all = pack != null || ui.achAll;
    const shown = all ? items : items.slice(0, 9);
    const wall = el('div', { className: 'xfw-achwall', style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '16px 6px', padding: '4px 0 2px' } }, shown.map((it) => cell(it, u, '62px')));
    const kids = [];
    if (pack != null || rar) {
      kids.push(el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px', fontSize: '0.78em' } }, [
        el('span', { textContent: `筛选：${[pack != null ? data.packs[pack] : '', rar ? RAR_NAME[rar] : ''].filter(Boolean).join(' · ')} · ${items.length} 个`, style: { flex: '1', opacity: '0.7', minWidth: '0' } }),
        linkText('清除', () => { ui.pack = null; ui.rar = null; ui.panel = null; ui.achAll = false; rerender(true); }),
      ]));
    }
    kids.push(items.length ? wall : note(ui.achFilter === 'got' ? '这里还没有点亮的成就，多聊聊就会有啦～' : ui.achFilter === 'locked' ? '这里全都点亮了！' : '没有符合的成就', { padding: '10px 0' }));
    if (pack == null && items.length > 9) {
      kids.push(el('div', {
        textContent: ui.achAll ? '收起 ›' : `展开全部 ${items.length} 个 ›`, className: 'xfw-more',
        onclick: () => { ui.achAll = !ui.achAll; rerender(true); },
        style: { textAlign: 'center', fontSize: '0.85em', color: ACC, paddingTop: '6px', borderTop: `1px dashed ${BD}`, cursor: 'pointer' },
      }));
    }
    // 成就墙标题旁边：「成就包 ▾」「稀有度 ▾」两个折叠筛选，点开才露出选项
    const countIn = (f) => [data.items.filter((it) => f(it) && u[it.id]).length, data.items.filter(f).length];
    const pill = (key, label, on) => el('span', {
      className: 'xfw-filtertab' + (on ? ' on' : '') + (ui.panel === key ? ' open' : ''),
      onclick: () => { ui.panel = ui.panel === key ? null : key; rerender(true); },
      style: { display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.78em', padding: '2px 9px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap', maxWidth: '9.5em',
        border: `1px solid ${on || ui.panel === key ? ACC : BD}`, ...(on ? { background: ACC, color: ON_ACC } : {}) },
    }, [el('span', { textContent: label, style: { overflow: 'hidden', textOverflow: 'ellipsis' } }), el('span', { textContent: ui.panel === key ? '▴' : '▾', style: { fontSize: '0.85em', flexShrink: '0' } })]);
    const opt = (label, n, on, pick, dot) => el('span', {
      className: 'xfw-filteropt' + (on ? ' on' : ''),
      onclick: () => { pick(); ui.panel = null; ui.achAll = false; rerender(true); },
      style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.76em', padding: '2px 8px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
        border: `1px solid ${on ? ACC : BD}`, ...(on ? { background: ACC, color: ON_ACC } : {}) },
    }, [dot ? el('span', { style: { width: '7px', height: '7px', borderRadius: '50%', background: dot, flexShrink: '0' } }) : null, label,
      n ? el('span', { textContent: `${n[0]}/${n[1]}`, style: { opacity: '0.6', fontSize: '0.9em' } }) : null]);
    let panel = null;
    if (ui.panel === 'pack') {
      panel = [opt('全部', null, pack == null, () => { ui.pack = null; }), ...data.packs.map((name, p) => opt(name, countIn((it) => it.pack === p), p === pack, () => { ui.pack = p; }))];
    } else if (ui.panel === 'rar') {
      panel = [opt('全部', null, !rar, () => { ui.rar = null; }), ...[1, 2, 3, 4].map((r) => opt(RAR_NAME[r], countIn((it) => it.rar === r), r === rar, () => { ui.rar = r; }, RAR_COLOR[r]))];
    }
    const heads = el('div', { style: { display: 'flex', gap: '6px', flexShrink: '1', minWidth: '0', justifyContent: 'flex-end' } }, [
      pill('pack', pack != null ? data.packs[pack] : '成就包', pack != null),
      pill('rar', rar ? RAR_NAME[rar] : '稀有度', !!rar),
    ]);
    body.append(block('成就墙', [
      panel ? el('div', { className: 'xfw-filterpanel', style: { display: 'flex', gap: '5px', flexWrap: 'wrap', padding: '8px', borderRadius: '12px', border: `1px dashed ${BD}`, background: 'rgba(127, 127, 127, 0.06)' } }, panel) : null,
      box(kids),
    ].filter(Boolean), heads, 'wall'));
    body.append(achSettings(rerender));
  }
  function achSettings(rerender) {
    const cfg = Ach.cfg();
    const [bm, bd] = String(cfg.bday || '').split('-').map((x) => parseInt(x, 10));
    const sel = (n, v, unit) => {
      const s = el('select', { className: 'text_pole', style: { margin: '0', width: '4.8em', minWidth: '4.8em', padding: '2px 4px' } });
      s.append(el('option', { value: '', textContent: '—' }));
      for (let i = 1; i <= n; i++) s.append(el('option', { value: String(i), textContent: `${i} ${unit}` }));
      s.value = v ? String(v) : '';
      return s;
    };
    const sm = sel(12, bm, '月');
    const sd = sel(31, bd, '日');
    const bNote = el('div', { style: { fontSize: '0.75em', opacity: '0.6', textAlign: 'right' } });
    const paintB = () => {
      const v = Ach.cfg().bday || '';
      const [m, d] = v.split('-').map((x) => parseInt(x, 10));
      bNote.textContent = sm.value && !sd.value ? '再选一下日期' : !sm.value && sd.value ? '再选一下月份' : v ? `已记下：${m} 月 ${d} 日` : '还没填';
    };
    paintB();
    const saveB = async () => {
      const m = sm.value;
      const d = sd.value;
      paintB();
      if (!!m !== !!d) return; // 只选了一半：先不存，也不重画
      const v = m && d ? `${pad2(m)}-${pad2(d)}` : '';
      if (v === (Ach.cfg().bday || '')) return;
      Ach.saveCfg((a) => { a.bday = v; });
      paintB();
      if (Ach.cfg().scanned) await Ach.evaluate();
    };
    sm.onchange = saveB;
    sd.onchange = saveB;
    const pop = el('input', { type: 'checkbox', checked: cfg.pop !== false, style: { margin: '0' }, onchange: (e) => Ach.saveCfg((a) => { a.pop = e.target.checked; }) });
    const snd = el('input', { type: 'checkbox', checked: cfg.sound !== false, style: { margin: '0' }, onchange: (e) => Ach.saveCfg((a) => { a.sound = e.target.checked; }) });
    const volIn = el('input', { type: 'range', min: '0', max: '100', step: '5', value: String(cfg.vol ?? 60), style: { flex: '1', minWidth: '0', margin: '0', accentColor: ACC } });
    const volTxt = el('span', { textContent: String(cfg.vol ?? 60), style: { width: '2.2em', textAlign: 'right', fontSize: '0.85em', opacity: '0.7' } });
    volIn.oninput = () => { volTxt.textContent = volIn.value; };
    volIn.onchange = () => {
      Ach.saveCfg((a) => { a.vol = Number(volIn.value); });
      Sfx.play(2, { force: true, vol: Number(volIn.value) });
    };
    const soundRow = (slot, label, demo) => {
      const sel = el('select', { className: 'text_pole', style: { margin: '0', flex: '1', minWidth: '0', padding: '2px 4px' } });
      const fill = async () => {
        const cur = Ach.cfg()[slot] || Sfx.soundOf(demo);
        sel.innerHTML = '';
        const opt = (v, t) => el('option', { value: v, textContent: t });
        const bb = await Sfx.baibai();
        if (bb) sel.append(el('optgroup', { label: '柏宝箱里的' }, BB_SOUNDS.map(([f, t]) => opt('bb:' + f, t))));
        else if (String(cur).startsWith('bb:')) sel.append(opt(cur, `${(BB_SOUNDS.find(([f]) => 'bb:' + f === cur) || [0, '柏宝箱'])[1]}（没找到柏宝箱）`));
        const mine = await Sfx.customName();
        if (mine) sel.append(el('optgroup', { label: '自己的' }, [opt('custom', mine)]));
        sel.value = cur;
      };
      fill();
      sel.onchange = () => {
        Ach.saveCfg((a) => { a[slot] = sel.value; });
        Sfx.play(demo, { force: true, vol: Number(volIn.value), sound: sel.value });
      };
      rowFills.push(fill);
      return el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em' } }, [el('span', { textContent: label, style: { flexShrink: '0', width: '5.2em' } }), sel]);
    };
    const rowFills = [];
    const mineName = el('span', { textContent: '', style: { flex: '1', minWidth: '0', opacity: '0.7', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } });
    Sfx.customName().then((n) => { mineName.textContent = n || '还没有'; });
    const mineRow = el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em' } }, [
      el('span', { textContent: '自己的音频', style: { flexShrink: '0', width: '5.2em' } }), mineName,
      coverFile(btn('选文件', null, { padding: '3px 10px', fontSize: '0.9em' }), { accept: 'audio/*,.mp3,.m4a,.wav,.ogg,.aac', label: '选自己的音频', onFiles: async (f) => {
        try {
          const n = await Sfx.setCustom(f);
          mineName.textContent = n;
          for (const fn of rowFills) await fn();
          toast('success', '选好了：在上面的下拉里挑「自己的」就能用');
        } catch (e) {
          toast('warning', errText(e));
        }
      } }),
    ]);
    const tryOut = el('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' } }, [
      el('span', { textContent: '试听 ♪', style: { fontSize: '0.8em', opacity: '0.7' } }),
      ...[1, 2, 3, 4].map((r) => el('span', {
        className: 'xfw-sfxtry', onclick: () => Sfx.play(r, { force: true, vol: Number(volIn.value) }),
        style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.76em', padding: '2px 8px', borderRadius: '999px', cursor: 'pointer', border: `1px solid ${BD}`, whiteSpace: 'nowrap' },
      }, [el('span', { style: { width: '7px', height: '7px', borderRadius: '50%', background: RAR_COLOR[r] } }), RAR_NAME[r]])),
    ]);
    const row = (label, ctl) => el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em' } }, [el('span', { textContent: label, style: { flex: '1' } }), ctl]);
    const last = cfg.api?.lastRun;
    return block('小设置', [box([
      el('div', { onclick: () => openApiPage(), style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em', cursor: 'pointer' } }, [
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { textContent: '剧情判定（副 API）' }),
          el('div', { textContent: !Judge.configured() ? '还没设置' : !Judge.enabled() ? '已关闭' : last ? `${last.ok ? '上次' : '上次失败'}：${last.msg}` : `已开启 · ${Judge.every() === 1 ? '每轮' : `每 ${Judge.every()} 轮`}判一次`,
            style: { fontSize: '0.85em', opacity: '0.6', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: last && !last.ok ? '#d9534f' : '' } }),
        ]),
        el('span', { className: 'xfw-go', textContent: '设置 ›' }),
      ]),
      row('我的生日（「生日快乐」要用）', el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, [el('div', { style: { display: 'flex', gap: '4px' } }, [sm, sd]), bNote])),
      el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em', cursor: 'pointer' } }, [el('span', { textContent: '聊天时点亮成就，右上角弹提醒', style: { flex: '1' } }), pop]),
      el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em', cursor: 'pointer' } }, [el('span', { textContent: '弹提醒时响一声', style: { flex: '1' } }), snd]),
      soundRow('sndLow', '普通 · 稀有', 2),
      soundRow('sndHigh', '史诗 · 传说', 4),
      mineRow,
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85em' } }, [el('span', { textContent: '音量' }), volIn, volTxt]),
      tryOut,
      el('div', { textContent: '声音用的是柏宝箱自带的那几段，要装着柏宝箱才有；没装的话可以选一个自己的音频。手机开着静音时可能听不到；iPhone 要在酒馆里随便点一下屏幕之后才能自己出声（聊天时点发送就算）。', style: { fontSize: '0.72em', opacity: '0.55', lineHeight: '1.45' } }),
      row(`统计更新于 ${Stats.lastScan() ? fmtStamp(Stats.lastScan()) : '—'}`, btn('从头重新统计', async () => {
        if (!(await askConfirm('从头重新统计？', ['会把所有聊天记录重新翻一遍（聊天多的话要等一会儿）。', '已经点亮的成就不会丢。']))) return;
        kickScan('reset');
        rerender();
      }, { padding: '4px 10px', fontSize: '0.9em' })),
    ])]);
  }

  // ---------- 成就详情 ----------
  let cur = null; // 正打开的陪伴页
  function openAchDetail(id) {
    const it = Ach.item(id);
    if (!it || !cur?.page?.isConnected) return;
    const { pane, page, body } = cur;
    const y = body.scrollTop;
    page.style.display = 'none';
    const dp = el('div', { className: 'xfw-achdetail', style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    pane.append(dp);
    const back = () => {
      dp.remove();
      page.style.display = 'flex';
      cur.rerender?.(true);
      body.scrollTop = y;
    };
    wbHeader(dp, '成就详情', back);
    const u = Ach.unlocked()[id];
    const got = !!u;
    const secret = !got && it.hidden && !showSecret();
    const p = Ach.progress()[id];
    const data = Ach.data();
    const scroll = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '12px', padding: '6px 2px 10px' } });
    dp.append(scroll);
    scroll.append(el('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', padding: '26px 0 2px' } }, [
      badgeEl(it, { got, size: '132px', secret }),
      el('div', { textContent: secret ? '？？？' : it.name, style: { fontSize: '1.25em', fontWeight: 'bold', marginTop: '6px', textAlign: 'center' } }),
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' } }, [
        el('span', { textContent: RAR_NAME[it.rar], style: { fontSize: '0.75em', fontWeight: 'bold', color: '#fff', background: RAR_COLOR[it.rar], padding: '1px 9px', borderRadius: '999px' } }),
        statChip(data.packs[it.pack]),
        statChip(it.kind === 'data' ? '看聊天记录算' : it.kind === 'mix' ? 'AI + 聊天记录' : 'AI 读剧情判断'),
      ]),
    ]));
    const sec = (label, kids) => block(label, [box(kids)]);
    scroll.append(sec('怎么解锁', [
      el('div', { textContent: secret ? '隐藏成就：达成以后才揭晓。（成就页上方勾「显示隐藏条件」可以先看）' : it.cond, style: { fontSize: '0.92em', lineHeight: '1.55' } }),
      secret ? null : chipRow([it.target ? `目标：${it.target}` : null, it.scope && it.scope !== '—' ? `范围：${it.scope}` : null, got ? `已达成：${fmtNum(Ach.countOf(id))} 次` : null]),
      got && !ONCE_ONLY.has(+id) ? (() => {
        const n = Ach.countOf(id);
        const next = [[5, '右上角的小蝴蝶结'], [20, '蝴蝶结和小花'], [50, '带飘带的大蝴蝶结'], [100, '闪闪的白金钻石框']].find(([x]) => n < x);
        return el('div', { textContent: next ? `再达成 ${next[0] - n} 次，徽章会多出${next[1]}` : '已经是最高的白金钻石框啦', style: { fontSize: '0.75em', opacity: '0.6' } });
      })() : null,
    ]));
    if (!got && p && p.max > 1 && !secret) {
      scroll.append(sec('进度', [
        el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '0.85em' } }, [el('span', { textContent: `${fmtNum(p.cur)} / ${fmtNum(p.max)} ${unitOf(it)}` }), el('b', { textContent: `${Math.floor((p.cur / p.max) * 100)}%`, style: { color: ACC } })]),
        el('div', { style: { height: '7px', borderRadius: '4px', background: 'rgba(127, 127, 127, 0.18)' } }, [el('div', { className: 'xfw-meter', style: { width: `${Math.min(100, (p.cur / p.max) * 100)}%`, height: '100%', borderRadius: '4px', background: ACC } })]),
        p.keys && p.keys.size ? el('div', { textContent: '已记：' + [...p.keys.entries()].map(([x, n]) => (n > 1 ? `${x} ×${n}` : x)).join('、'), style: { fontSize: '0.78em', opacity: '0.7' } }) : null,
        it.scope === '同一个聊天' ? el('div', { textContent: '只算同一个聊天里的；这里显示进度最多的那个聊天。', style: { fontSize: '0.72em', opacity: '0.55' } }) : null,
      ]));
    }
    if (got) {
      scroll.append(sec('第一次点亮', [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
          u[1] ? face(u[1], '40px', true) : null,
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('b', { textContent: fmtStamp(u[0]) }),
            el('div', { textContent: u[1] || u[2] ? `那时在和 ${charName(u[1]) || u[2]} 聊天` : '', style: { fontSize: '0.8em', opacity: '0.7', marginTop: '2px' } }),
          ]),
        ]),
      ]));
    } else if (it.kind !== 'data' && !Judge.configured()) {
      scroll.append(el('div', { style: { fontSize: '0.75em', opacity: '0.75', lineHeight: '1.5', padding: '0 4px' } }, [
        '这是剧情类成就：填好副 API 以后，聊天时会读最近几楼的正文来判断，点亮时把那句原文也留下来。 ',
        linkText('去设置副 API ›', () => { back(); openApiPage(); }),
      ]));
    } else if (it.kind !== 'data' && !got) {
      scroll.append(note('聊天时副 API 会读最近几楼的正文来判断；每次记下的原文都会放在这里。', { textAlign: 'left', lineHeight: '1.5', padding: '0 4px' }));
    }
    let memo = it.kind !== 'data' && !secret ? (p?.list || []) : [];
    if (!memo.length && got && u[4]) memo = [{ q: u[4], f: u[5], t: u[0], av: u[1], n: u[2] }];
    if (memo.length) {
      scroll.append(block('回忆录', memo.slice(-60).map((e) => el('div', {
        className: 'xfw-memo',
        style: { padding: '8px 10px', borderRadius: '10px', borderLeft: `3px solid ${RAR_COLOR[it.rar]}`, background: 'rgba(127, 127, 127, 0.08)', display: 'flex', flexDirection: 'column', gap: '4px' },
      }, [
        el('div', { textContent: `「${e.q}」`, style: { fontSize: '0.9em', lineHeight: '1.6', whiteSpace: 'pre-wrap' } }),
        el('div', { textContent: [e.n || charName(e.av), `#${e.f}`, fmtStamp(e.t), e.e, e.key && e.key !== e.e ? e.key : ''].filter(Boolean).join(' · '), style: { fontSize: '0.72em', opacity: '0.6' } }),
      ])), el('span', { textContent: `${memo.length} 条`, style: { fontSize: '0.8em', opacity: '0.6' } })));
    } else if (it.id === 273 && !Ach.cfg().bday) {
      scroll.append(note('还没填生日：成就页最下面「小设置」里填好就能算。', { textAlign: 'left', padding: '0 4px' }));
    }
    if (!secret && it.hint && it.kind !== 'ai') scroll.append(sec('怎么算的', [el('div', { textContent: it.hint, style: { fontSize: '0.8em', opacity: '0.75', lineHeight: '1.55' } })]));
  }

  // ---------- 某个角色：你们俩的陪伴数据 + 一起点亮的成就 ----------
  function openRole(av) {
    if (!cur?.page?.isConnected) return;
    const { pane, page, body } = cur;
    const y = body.scrollTop;
    page.style.display = 'none';
    pane.querySelector('.xfw-roledetail')?.remove();
    const dp = el('div', { className: 'xfw-roledetail', style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    pane.append(dp);
    const back = () => {
      dp.remove();
      page.style.display = 'flex';
      cur.rerender?.(true);
      body.scrollTop = y;
    };
    wbHeader(dp, '你们俩', back);
    const scroll = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '12px', padding: '6px 2px 10px' } });
    dp.append(scroll);
    const A = Stats.get();
    const C = A?.chars.get(av);
    const today = dayNo(Date.now());
    scroll.append(box([
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } }, [
        face(av, '64px', true),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('b', { textContent: charName(av) || '（已删除的卡）', style: { fontSize: '1.15em' } }),
          C ? el('div', { textContent: `认识 ${today - dayNo(C.first) + 1} 天 · 聊了 ${C.days.size} 天`, style: { fontSize: '0.8em', opacity: '0.7', marginTop: '3px' } }) : null,
          C ? el('div', { textContent: `第一次说话：${fmtDay(dayNo(C.first), true)}`, style: { fontSize: '0.75em', opacity: '0.55', marginTop: '2px' } }) : null,
        ]),
        hasCard(av) ? linkText('角色卡档案 ›', () => jumpCard(av, () => openCompanion({ view: ui.view, back: cur?.back }).then(() => openRole(av)))) : null,
      ]),
      C ? chipRow([`陪了 ${fmtHours(C.ms)}`, `最高 ${fmtNum(C.floor)} 楼`, fmtCount(C.msgs, '条消息'), `${C.chats} 个聊天`]) : null,
    ]));
    // 一起点亮的：第一次就是和他点亮的，或者回忆录里有和他的
    const data = Ach.data();
    const u = Ach.unlocked();
    const evs = Ach.ev();
    const mine = [];
    for (const it of data?.items || []) {
      if (!u[it.id]) continue;
      const withHim = (evs[it.id] || []).filter((e) => e.av === av).length;
      const first = u[it.id][1] === av;
      if (withHim || first) mine.push({ it, n: Math.max(withHim, first ? 1 : 0), first });
    }
    mine.sort((p, q) => q.n - p.n || q.it.rar - p.it.rar || (u[q.it.id][0] - u[p.it.id][0]));
    const wall = el('div', { className: 'xfw-achwall', style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '16px 6px', padding: '4px 0 2px' } }, mine.map(({ it, n }) =>
      el('div', { className: 'xfw-achcell got', onclick: () => { back(); openAchDetail(it.id); }, style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px', minWidth: '0', cursor: 'pointer' } }, [
        badgeEl(it, { got: true, size: '62px' }),
        el('div', { textContent: it.name, style: { fontSize: '11.5px', textAlign: 'center', lineHeight: '1.25', width: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
        el('div', { textContent: n > 1 ? `一起 ${n} 次` : RAR_NAME[it.rar], style: { fontSize: '9.5px', color: RAR_COLOR[it.rar], fontWeight: 'bold', marginTop: '-3px' } }),
      ])));
    scroll.append(block(`一起点亮的成就 · ${mine.length}`, [box(mine.length ? [wall] : [note('还没有和他一起点亮的成就，多聊聊吧～', { padding: '10px 0' })])]));
  }

  // ---------- 手账：一张卡一页——上面是卡的照片、评分和玩后感，下面是最近三条存档的评价 ----------
  // av：翻页翻到的那张卡（换排序、筛选也跟着它）；fromList：从列表点进来的，翻页上面有「‹ 回列表」
  const jr = { av: '', i: 0, mode: 'page', mood: '', moodOpen: false, q: '', sort: 'play', desc: true, fromList: false, open: new Set(), more: new Set() };
  function viewJournal(body, rerender) {
    const all = Cards.journalCards ? Cards.journalCards() : [];
    const charOf = (av) => (ctx().characters || []).find((x) => x && x.avatar === av);
    const moodsOf = (e) => [...(e.card?.moods || []), ...e.saves.flatMap((x) => x.moods || [])];
    const usedMoods = [...new Set(all.flatMap(moodsOf))].sort((a, b) => moodRank(a) - moodRank(b));
    if (jr.mood && !usedMoods.includes(jr.mood)) jr.mood = '';
    // 最近游玩：卡上次聊天的时间（读不到就用写玩后感的时间）
    const playOf = (e) => Number(charOf(e.av)?.date_last_chat) || e.last || 0;
    let list = [];
    const filterSort = () => {
      const q = jr.q.trim().toLowerCase();
      const dir = jr.desc ? 1 : -1;
      list = all.filter((e) => (!jr.mood || moodsOf(e).includes(jr.mood))
        && (!q || [charOf(e.av)?.name || '', e.card?.text || '', ...e.saves.map((x) => `${x.title}\n${x.text || ''}`)].join('\n').toLowerCase().includes(q)))
        .sort((a, b) => {
          if (jr.sort === 'score') {
            if (!a.score !== !b.score) return a.score ? -1 : 1; // 没打分的不管正序倒序都排在最后
            if (a.score !== b.score) return (b.score - a.score) * dir;
            return playOf(b) - playOf(a);
          }
          return (playOf(b) - playOf(a)) * dir;
        });
      const at = list.findIndex((e) => e.av === jr.av);
      jr.i = at >= 0 ? at : Math.max(0, Math.min(jr.i, list.length - 1));
      jr.av = list[jr.i]?.av || '';
    };
    filterSort();
    if (!all.length) {
      body.append(box([
        bunSay('手账还是空的。去角色卡档案里，给卡或者存档写一篇玩后感吧～', { padding: '10px 2px 2px', opacity: '0.75' }),
        el('div', { style: { textAlign: 'right', fontSize: '0.85em' } }, [linkText('✎ 批量写 ›', () => openBatchPage())]),
      ]));
      return;
    }
    const sm = { fontSize: '0.78em', padding: '2px 10px' };
    const pill = (t, on, fn) => chip(t, on, fn, sm);
    const search = el('input', { className: 'text_pole', type: 'search', placeholder: '搜卡名、存档名、写的字…', value: jr.q, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
    search.addEventListener('input', () => { jr.q = search.value; jr.av = ''; jr.i = 0; filterSort(); paintList(); });
    const filters = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
    const holder = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    body.append(el('div', { className: 'xfw-journaltop', style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [search, filters]), holder);
    const toMode = (m) => {
      jr.mode = m;
      if (m === 'page') jr.fromList = false;
      paintFilters();
      paintList(m === 'list');
    };
    const refilter = () => { filterSort(); paintFilters(); paintList(); body.scrollTop = 0; };
    const paintFilters = () => {
      filters.innerHTML = '';
      // 心情：收起来是一个按钮，点开挑小兔
      const moodBtn = el('span', {
        className: 'xfw-moodpick' + (jr.moodOpen ? ' open' : ''),
        onclick: (ev) => { ev.stopPropagation(); jr.moodOpen = !jr.moodOpen; paintFilters(); },
        style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.78em', padding: jr.mood ? '0 9px 0 4px' : '2px 10px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: '0', userSelect: 'none', border: `1px solid ${BD}`, minHeight: '1.9em', boxSizing: 'border-box', ...(jr.mood ? { background: ACC, color: ON_ACC } : {}) },
      }, [
        jr.mood ? moodTag(jr.mood, false, null, { border: 'none', padding: '0 2px', fontSize: '1em', background: 'transparent' }) : doc.createTextNode('全部心情'),
        el('span', { textContent: jr.moodOpen ? '▴' : '▾', style: { fontSize: '0.85em', opacity: '0.7' } }),
      ]);
      filters.append(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        pill('翻页', jr.mode === 'page', () => toMode('page')),
        pill('列表', jr.mode === 'list', () => toMode('list')),
        el('span', { textContent: '·', style: { opacity: '0.3' } }),
        moodBtn,
        el('span', { style: { flex: '1' } }),
        pill('✎ 批量写', false, () => openBatchPage()),
      ]));
      if (jr.moodOpen) {
        const pickMood = (k) => { jr.mood = k; jr.moodOpen = false; refilter(); };
        filters.append(el('div', { className: 'xfw-moodpanel', style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', padding: '8px', borderRadius: '12px', border: `1px dashed ${BD}` } }, [
          pill('全部', !jr.mood, () => pickMood('')),
          ...usedMoods.map((k) => moodTag(k, jr.mood === k, () => pickMood(jr.mood === k ? '' : k), { fontSize: '0.78em' })),
        ]));
      }
      // 列表：按最近游玩 / 评分排，旁边的按钮换正序倒序
      if (jr.mode === 'list') {
        const dirTxt = jr.sort === 'score' ? (jr.desc ? '高→低' : '低→高') : (jr.desc ? '新→旧' : '旧→新');
        filters.append(el('div', { className: 'xfw-journalsort', style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
          el('span', { textContent: '排序', style: { fontSize: '0.75em', opacity: '0.6' } }),
          pill('最近游玩', jr.sort === 'play', () => { jr.sort = 'play'; refilter(); }),
          pill('评分', jr.sort === 'score', () => { jr.sort = 'score'; refilter(); }),
          el('span', {
            className: 'xfw-sortdir', title: dirTxt, 'aria-label': dirTxt,
            onclick: (ev) => { ev.stopPropagation(); jr.desc = !jr.desc; refilter(); },
            style: { display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.78em', padding: '2px 10px', borderRadius: '999px', border: `1px solid ${BD}`, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' },
          }, [el('i', { className: 'fa-solid ' + (jr.desc ? 'fa-arrow-down-wide-short' : 'fa-arrow-up-short-wide') }), el('span', { textContent: dirTxt, style: { opacity: '0.75' } })]),
        ]));
      }
    };
    const back = () => openCompanion({ view: 'journal', back: cur?.back });
    const toCard = (av, t = '去档案 ›') => (charOf(av) ? linkText(t, () => jumpCard(av, back)) : null);
    // 拍立得：卡的头像，歪一点，顶上贴一截纸胶带
    const polaroid = (av) => {
      const c = charOf(av);
      const pic = Covers.node(av, c?.name, Cards.thumbUrl('avatar', av), { width: '100%', borderRadius: '0' });
      return el('div', { className: 'xfw-polaroid', style: { position: 'relative', width: '96px', flexShrink: '0', padding: '5px 5px 0', background: '#fffdf8', border: '1px solid rgba(0,0,0,0.08)', boxShadow: '0 2px 6px rgba(0,0,0,0.12)', transform: 'rotate(-3deg)', marginTop: '6px', boxSizing: 'border-box' } }, [
        el('div', { className: 'xfw-tape', style: { position: 'absolute', top: '-8px', left: '22px', width: '52px', height: '15px', background: 'rgba(244, 192, 209, 0.75)', transform: 'rotate(-6deg)' } }),
        pic,
        el('div', { textContent: c?.name || '（卡不在了）', style: { fontSize: '0.72em', color: '#5f5e5a', textAlign: 'center', padding: '4px 2px 6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'serif' } }),
      ]);
    };
    const stamp = (t) => el('span', { textContent: fmtDayCn(t), style: { fontSize: '0.72em', opacity: '0.6', whiteSpace: 'nowrap', flexShrink: '0' } });
    // 存档的玩后感：长的先露三行，点一下在原地展开，再点一下收起
    const saveBox = (av, x) => {
      const key = `${av}\n${x.id || x.title}`;
      const tip = el('div', { className: 'xfw-rvmore', style: { display: 'none', fontSize: '0.75em', opacity: '0.6', textAlign: 'right', marginTop: '-2px' } });
      const kids = Cards.reviewBody(x, { clamp: 3 });
      const text = kids.find((n) => n.classList.contains('xfw-rvtext'));
      const wrap = el('div', { className: 'xfw-journalsave', style: { display: 'flex', flexDirection: 'column', gap: '5px', padding: '9px 11px', borderRadius: '10px', border: `1px solid ${BD}` } }, [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          el('b', { textContent: x.title, style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.88em' } }),
          x.stars ? starsEl(x.stars, { size: '0.85em' }) : null,
          stamp(x.up || x.at),
        ].filter(Boolean)),
        ...kids,
        !String(x.text || '').trim() && !(x.moods || []).length ? el('div', { textContent: '（只打了分）', style: { fontSize: '0.78em', opacity: '0.5' } }) : null,
        tip,
      ].filter(Boolean));
      if (!text) return wrap;
      let long = false;
      const paint = () => {
        const on = jr.open.has(key);
        Object.assign(text.style, on ? { display: 'block', overflow: 'visible' } : { display: '-webkit-box', overflow: 'hidden' });
        tip.style.display = long ? 'block' : 'none';
        tip.textContent = on ? '收起 ▴' : '展开 ▾';
        wrap.classList.toggle('open', on);
        wrap.setAttribute('aria-expanded', String(on));
      };
      // 画出来以后才知道三行放不放得下；放得下的不用展开
      requestAnimationFrame(() => {
        if (!wrap.isConnected) return;
        long = text.scrollHeight - text.clientHeight > 2;
        if (!long) return;
        wrap.setAttribute('role', 'button');
        wrap.style.cursor = 'pointer';
        wrap.addEventListener('click', () => {
          if (String(P.getSelection?.() || '')) return; // 在选字，不收
          if (jr.open.has(key)) jr.open.delete(key);
          else jr.open.add(key);
          paint();
        });
        paint();
      });
      return wrap;
    };
    const page = (e) => {
      const cr = e.card;
      const top = el('div', { style: { display: 'flex', gap: '14px', alignItems: 'flex-start' } }, [
        polaroid(e.av),
        el('div', { style: { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '6px' } }, [
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, [
            e.score ? starsEl(e.score, { size: '1.25em' }) : el('span', { textContent: '还没打分', style: { fontSize: '0.8em', opacity: '0.5' } }),
            e.score ? el('span', { textContent: `${Number(e.score).toFixed(e.score % 1 ? 1 : 0)}${e.auto ? ' · 存档平均' : ''}`, style: { fontSize: '0.72em', opacity: '0.6' } }) : null,
          ].filter(Boolean)),
          el('div', { className: 'xfw-journalcard', style: { padding: '8px 10px', borderRadius: '8px', border: `1px dashed ${BD}`, minHeight: '84px', boxSizing: 'border-box', fontSize: '0.92em', lineHeight: '1.7', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
            String(cr?.text || '').trim() ? [cr.text] : [el('span', { style: { opacity: '0.55', fontSize: '0.88em' } }, ['还没给这张卡写玩后感 ', toCard(e.av, '写一篇 ›')].filter(Boolean))]),
        ]),
      ]);
      // 虚线 + 卡的心情
      const line = el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '2px 0' } }, [
        el('div', { style: { flex: '1', borderTop: `2px dotted ${BD}` } }),
        ...(cr?.moods || []).map((k) => moodTag(k, true, null, { fontSize: '0.8em', padding: '1px 6px' })),
      ]);
      const kids = [top, line];
      const all = jr.more.has(e.av);
      const latest = all ? e.saves : e.saves.slice(0, 3);
      if (latest.length) kids.push(...latest.map((x) => saveBox(e.av, x)));
      else kids.push(el('div', { textContent: '存档还没有评价', style: { fontSize: '0.8em', opacity: '0.5', padding: '4px 2px' } }));
      kids.push(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.75em' } }, [
        e.saves.length > 3 ? linkText(all ? '收起 ▴' : `还有 ${e.saves.length - 3} 篇 ▾`, () => {
          if (all) jr.more.delete(e.av);
          else jr.more.add(e.av);
          const y = body.scrollTop;
          paintList();
          body.scrollTop = y;
        }) : null,
        el('span', { style: { flex: '1' } }),
        toCard(e.av),
      ].filter(Boolean)));
      return el('div', { className: 'xfw-journalpage xfw-compbox', style: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '16px 14px 12px', borderRadius: '14px', border: `1px solid ${BD}`, background: 'var(--xfw-soft, rgba(127,127,127,0.04))' } }, kids);
    };
    const paintList = (focus) => {
      holder.innerHTML = '';
      if (!list.length) {
        holder.append(bunSay('小兔没找到…换个条件试试？', { opacity: '0.7', padding: '6px 2px' }));
        return;
      }
      if (jr.mode === 'list') {
        let mine = null;
        list.forEach((e, idx) => {
          const c = charOf(e.av);
          const latest = e.card?.text || e.saves[0]?.text || '';
          const pic = img(Cards.thumbUrl('avatar', e.av), '36px');
          Object.assign(pic.style, { height: '48px', borderRadius: '6px' });
          const row = box([
            el('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, [
              pic,
              el('div', { style: { flex: '1', minWidth: '0' } }, [
                el('b', { textContent: c?.name || '（卡不在了）', style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
                el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', fontSize: '0.8em' } }, [
                  e.score ? starsEl(e.score) : el('span', { textContent: '没打分', style: { opacity: '0.5' } }),
                  el('span', { textContent: `${(e.card ? 1 : 0) + e.saves.length} 篇`, style: { opacity: '0.6' } }),
                ]),
              ]),
              stamp(e.last),
            ]),
            latest ? el('div', { textContent: latest, style: { fontSize: '0.85em', lineHeight: '1.6', opacity: '0.8', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: '2', WebkitBoxOrient: 'vertical' } }) : null,
          ].filter(Boolean), true, { cursor: 'pointer', padding: '10px 12px' });
          row.classList.add('xfw-journalrow');
          row.dataset.av = e.av;
          row.addEventListener('click', () => {
            jr.mode = 'page';
            jr.i = idx;
            jr.av = e.av;
            jr.fromList = true;
            paintFilters();
            paintList();
            body.scrollTop = 0;
          });
          if (focus && e.av === jr.av) mine = row;
          holder.append(row);
        });
        // 从翻页回来：滚到刚刚翻到的那张，轻轻亮一下
        if (mine) {
          mine.style.outline = `2px solid ${ACC}`;
          mine.style.outlineOffset = '-1px';
          requestAnimationFrame(() => {
            const b = body.getBoundingClientRect();
            const r = mine.getBoundingClientRect();
            body.scrollTop += r.top - b.top - (b.height - r.height) / 2;
          });
          setTimeout(() => { mine.style.outline = ''; }, 1600);
        }
        return;
      }
      jr.i = Math.max(0, Math.min(jr.i, list.length - 1));
      jr.av = list[jr.i].av;
      if (jr.fromList) {
        holder.append(el('div', { style: { fontSize: '0.85em', marginBottom: '-4px' } }, [linkText('‹ 回列表', () => toMode('list'))]));
      }
      const pg = page(list[jr.i]);
      let x0 = null;
      pg.addEventListener('touchstart', (ev) => { x0 = ev.touches[0].clientX; }, { passive: true });
      pg.addEventListener('touchend', (ev) => {
        if (x0 == null) return;
        const dx = ev.changedTouches[0].clientX - x0;
        x0 = null;
        if (Math.abs(dx) > 50) turn(dx < 0 ? 1 : -1);
      });
      holder.append(pg);
      holder.append(el('div', { className: 'xfw-journalnav', style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
        btn('‹ 上一张', () => turn(-1), { flex: '1', textAlign: 'center', padding: '7px' }),
        el('span', { textContent: `${jr.i + 1} / ${list.length}`, style: { opacity: '0.7', fontSize: '0.85em', whiteSpace: 'nowrap' } }),
        btn('下一张 ›', () => turn(1), { flex: '1', textAlign: 'center', padding: '7px' }),
      ]));
      function turn(d) {
        jr.i = (jr.i + d + list.length) % list.length;
        jr.av = list[jr.i].av;
        paintList();
        holder.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    };
    paintFilters();
    paintList();
  }
  const fmtDayCn = (t) => {
    if (!t) return '';
    const d = new Date(t);
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  };

  // ---------- 副 API 设置页 ----------
  const apiPageStyle = { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' };
  // 从成就页进：盖在成就页上面，返回时露出原来的成就页
  // 批量写玩后感：和副 API 设置一样占满这一页，存完回到手账
  // leave：从「整理」进来的，写完或返回都回整理；从手账进来的回手账
  function openBatchPage(leave) {
    if (!cur?.page?.isConnected || !Cards.batchReview) return;
    const { pane, page, body } = cur;
    const y = body.scrollTop;
    page.style.display = 'none';
    const dp = el('div', { className: 'xfw-batchpage', style: apiPageStyle });
    pane.append(dp);
    const done = (saved) => {
      if (leave) return leave();
      dp.remove();
      page.style.display = 'flex';
      cur.rerender?.(!saved);
      if (!saved) body.scrollTop = y;
    };
    let quit = null;
    wbHeader(dp, '批量写玩后感', () => quit?.());
    quit = Cards.batchReview(dp, done);
  }
  function openApiPage() {
    if (!cur?.page?.isConnected) return;
    const { pane, page, body } = cur;
    const y = body.scrollTop;
    page.style.display = 'none';
    pane.querySelector('.xfw-achdetail')?.remove();
    const dp = el('div', { className: 'xfw-apipage', style: apiPageStyle });
    pane.append(dp);
    renderApi(dp, () => {
      dp.remove();
      page.style.display = 'flex';
      cur.rerender?.(true);
      body.scrollTop = y;
    });
  }
  // 从设置页、小兔分类页进：占满那一页，返回时回到来的地方
  async function apiSettings(pane, back) {
    try {
      await Ach.load();
    } catch (e) { /* 读不到成就设置也能填连接 */ }
    pane.innerHTML = '';
    const dp = el('div', { className: 'xfw-apipage', style: apiPageStyle });
    pane.append(dp);
    renderApi(dp, back);
  }
  function renderApi(dp, done) {
    const conns = [];
    const back = () => {
      for (const c of conns) c.flush();
      done();
    };
    wbHeader(dp, '副 API 设置', back);
    const scroll = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '12px', padding: '4px 2px 10px' } });
    dp.append(scroll);
    const input = (val, ph, type = 'text') => el('input', { className: 'text_pole', value: val || '', placeholder: ph, type, autocomplete: 'off', spellcheck: false, style: { margin: '0', width: '100%', minWidth: '0', boxSizing: 'border-box' } });
    const hint = (t) => el('div', { textContent: t, style: { fontSize: '0.72em', opacity: '0.6', lineHeight: '1.45', wordBreak: 'break-all' } });
    const label = (t) => el('div', { textContent: t, style: { fontSize: '0.82em', opacity: '0.75' } });
    const dot = (ok) => el('span', { style: { width: '9px', height: '9px', borderRadius: '50%', background: ok ? '#4caf6a' : '#d9534f', flexShrink: '0', marginTop: '6px' } });
    // 一套连接（地址、密钥、模型、测试）：api 是成就判定那个，api2 是小兔单独的那个
    function connBox(key) {
      let tmr = 0;
      const a = { ...(Ach.cfg()[key] || {}) };
      const save = (patch) => {
        Object.assign(a, patch);
        Ach.saveCfg((x) => { x[key] = { ...(x[key] || {}), ...patch }; });
      };
      const urlIn = input(a.url, '比如 https://api.deepseek.com/v1');
      const keyIn = input(a.key, 'sk-……', 'password');
      const modelIn = input(a.model, '比如 deepseek-chat');
      const urlHint = hint('');
      const paintUrl = () => {
        const ep = Judge.endpoint(urlIn.value);
        urlHint.textContent = ep ? `实际请求：${ep}` : '填 OpenAI 格式的接口地址（中转站一般以 /v1 结尾）';
      };
      paintUrl();
      function flush() {
        clearTimeout(tmr);
        if (!dp.isConnected && !tmr) return;
        save({ url: urlIn.value.trim(), key: keyIn.value.trim(), model: modelIn.value.trim() });
      }
      const later = () => {
        clearTimeout(tmr);
        tmr = setTimeout(flush, 500);
      };
      urlIn.oninput = () => {
        paintUrl();
        later();
      };
      keyIn.oninput = later;
      modelIn.oninput = later;
      const eye = el('span', { textContent: '👁', title: '显示 / 隐藏', onclick: () => { keyIn.type = keyIn.type === 'password' ? 'text' : 'password'; }, style: { cursor: 'pointer', padding: '0 4px', flexShrink: '0', opacity: '0.7' } });
      const modelList = el('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap' } });
      const showModels = async () => {
        flush();
        modelList.innerHTML = '';
        modelList.append(muted('读取中…'));
        try {
          const list = await Judge.models(a);
          modelList.innerHTML = '';
          if (!list.length) modelList.append(muted('这个接口没给模型列表，手动填就好'));
          for (const m of list.slice(0, 80)) {
            modelList.append(chip(m, m === modelIn.value.trim(), () => {
              modelIn.value = m;
              flush();
              for (const x of modelList.children) {
                const on = x.textContent === m;
                x.style.background = on ? ACC : 'transparent';
                x.style.color = on ? ON_ACC : 'inherit';
              }
            }));
          }
        } catch (e) {
          modelList.innerHTML = '';
          modelList.append(muted(errText(e), { color: '#d9534f', opacity: '0.9' }));
        }
      };
      const status = el('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-start', fontSize: '0.85em', lineHeight: '1.5' } });
      const paintStatus = (r) => {
        status.innerHTML = '';
        if (!r) return status.append(muted('还没测试过'));
        status.append(dot(r.ok), el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { textContent: r.msg, style: { fontWeight: r.ok ? 'bold' : 'normal', color: r.ok ? '' : '#d9534f', wordBreak: 'break-word' } }),
          muted(`测试于 ${fmtStamp(r.at)}`),
        ]));
      };
      paintStatus(a.test);
      const testBtn = btn('测试连接', async () => {
        flush();
        if (!Judge.configured(a)) return paintStatus({ ok: false, msg: '接口地址、密钥、模型名都要填好', at: Date.now() });
        testBtn.textContent = '测试中…';
        testBtn.style.pointerEvents = 'none';
        const r = await Judge.test(a);
        save({ test: r });
        if (!dp.isConnected) return;
        paintStatus(r);
        testBtn.textContent = '测试连接';
        testBtn.style.pointerEvents = '';
      }, { alignSelf: 'flex-start' });
      const node = box([
        label('接口地址'), urlIn, urlHint,
        label('密钥'), el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [keyIn, eye]),
        hint('只存在这台设备的酒馆设置里，不会放进扩展，也不会发给别人。'),
        el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, [el('span', { textContent: '模型名', style: { fontSize: '0.82em', opacity: '0.75', flex: '1' } }), linkText('读取模型列表', showModels)]),
        modelIn, modelList,
        el('div', { style: { borderTop: `1px dashed ${BD}`, paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [testBtn, status]),
      ]);
      const c = { node, flush, a, save };
      conns.push(c);
      return c;
    }
    const main = connBox('api');
    const a = main.a;
    const save = main.save;
    const flush = main.flush;
    // 小兔的副 API：跟上面用同一个，或者单独设一个更聪明的；勾上的功能才用它
    const smart = connBox('api2');
    const smartWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
    const paintSmart = () => {
      const b = Ach.cfg().api2 || {};
      const own = b.same === false;
      const use = Judge.smartUse();
      smartWrap.innerHTML = '';
      smartWrap.append(capsule([['same', '跟上面用同一个'], ['own', '单独设一个']], own ? 'own' : 'same', (k) => {
        smart.flush();
        smart.save({ same: k !== 'own' });
        paintSmart();
      }, { cls: 'xfw-apismart', fill: true, pad: '5px 0' }));
      if (!own) {
        smartWrap.append(hint('问小兔、小兔分类、写简介都用上面那个连接。想给问小兔换个更聪明的模型，点「单独设一个」。'));
        return;
      }
      smartWrap.append(
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
          label('用在哪（没勾的继续用上面那个）'),
          el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, Judge.SMART_FEATS.map(([k, t]) => chip(t, !!use[k], () => {
            smart.save({ use: { ...use, [k]: !use[k] } });
            paintSmart();
          }, { fontSize: '0.85em', padding: '4px 11px' }))),
          hint('给灵感最吃脑子，挑卡也会好一些；分类和写简介一次要过很多张卡，聪明模型会慢、也更贵。顶尖模型有的审核更严，换了以后先试一次。'),
        ]),
        smart.node,
      );
    };
    paintSmart();
    const onBox = el('input', { type: 'checkbox', checked: a.on !== false, style: { margin: '0' }, onchange: (e) => save({ on: e.target.checked }) });
    const everyBox = el('div');
    const paintEvery = () => {
      everyBox.innerHTML = '';
      everyBox.append(segCtl([['1', '每轮'], ['2', '每 2 轮'], ['3', '每 3 轮'], ['5', '每 5 轮']], String(Judge.every()), (v) => {
        save({ every: Number(v) });
        paintEvery();
      }, true));
    };
    paintEvery();
    const logBox = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
    const paintLog = () => {
      logBox.innerHTML = '';
      const L = Judge.log();
      const last = Ach.cfg().api?.lastRun;
      const rows = L.length ? L.slice(0, 8) : last ? [last] : [];
      if (!rows.length) return logBox.append(muted('还没判定过。设置好以后，角色每回复一次（或每几轮）会自动判一次。'));
      for (const r of rows) {
        logBox.append(el('div', { style: { display: 'flex', gap: '8px', fontSize: '0.8em', lineHeight: '1.45' } }, [
          dot(r.ok),
          el('div', { style: { flex: '1', minWidth: '0', wordBreak: 'break-word' } }, [el('div', { textContent: r.msg }), muted(`${fmtStamp(r.at)}${r.range ? ' · ' + r.range : ''}`)]),
        ]));
      }
    };
    paintLog();
    const runBtn = btn('现在判定一次', async () => {
      flush();
      if (!Judge.configured()) return toast('warning', '先把接口地址、密钥、模型名填好');
      runBtn.textContent = '判定中…';
      runBtn.style.pointerEvents = 'none';
      await Judge.go({ force: true });
      if (!dp.isConnected) return;
      runBtn.textContent = '现在判定一次';
      runBtn.style.pointerEvents = '';
      paintLog();
    }, { alignSelf: 'flex-start' });
    const off = Stats.on(() => {
      if (!dp.isConnected) return off();
      paintLog();
    });
    scroll.append(
      bunSay('剧情成就用这个连接；问小兔想用更聪明的模型，可以在「小兔的副 API」里单独设一个', { opacity: '0.8', padding: '0 2px' }),
      block('连接', [main.node]),
      block('小兔的副 API', [box([smartWrap])]),
      block('剧情成就', [box([
        el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9em', cursor: 'pointer' } }, [el('span', { textContent: '聊天时自动判定剧情成就', style: { flex: '1' } }), onBox]),
        hint('角色每回复完一次（或每几轮），读一次最近几楼的正文，看有没有达成剧情成就。以前的聊天不补判。'),
      ])]),
      block('多久判一次', [box([
        everyBox,
        hint('从上次判到的地方接着读，中间的新楼层都会读到（不足 5 楼会补几楼前文，补读的不重复算）。每判一次 = 调用一次 AI：发最近几楼正文，加上还没点亮的剧情成就条件，大约两万字上下。'),
      ])]),
      block('最近判定', [box([logBox, runBtn])]),
    );
  }

  // ---------- 整页 ----------
  async function mount(pane, back, opts = {}) {
    if (opts.view) ui.view = opts.view;
    if (opts.ach) {
      ui.view = 'ach';
      ui.pack = null;
    }
    pane.innerHTML = '';
    const page = el('div', { className: 'xfw-comp', style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    pane.append(page);
    wbHeader(page, '手账', back);
    const top = el('div', { style: { flexShrink: '0', display: 'flex', flexDirection: 'column', gap: '6px' } });
    const body = el('div', { className: 'xfw-compbody xfw-scroll', style: { flex: '1', minHeight: '0', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', padding: '2px 1px 8px' } });
    page.append(top, body);
    cur = { pane, page, body, back, rerender: null };
    const bar = el('div', { style: { display: 'none', flexDirection: 'column', gap: '3px' } });
    const paintBar = () => {
      const st = Stats.state();
      bar.style.display = st.running ? 'flex' : 'none';
      if (!st.running) return;
      bar.innerHTML = '';
      bar.append(
        el('div', { textContent: Ach.cfg().scanned ? `正在更新聊天记录… ${st.done} / ${st.total}` : `第一次要把以前的聊天记录翻一遍… ${st.done} / ${st.total} 个角色`, style: { fontSize: '0.75em', opacity: '0.7' } }),
        el('div', { style: { height: '4px', borderRadius: '2px', background: 'rgba(127, 127, 127, 0.18)' } }, [el('div', { style: { width: `${st.total ? (st.done / st.total) * 100 : 0}%`, height: '100%', borderRadius: '2px', background: ACC, transition: 'width 0.3s' } })]),
      );
    };
    const rerender = (keep) => {
      if (!page.isConnected) return;
      const y = body.scrollTop;
      top.innerHTML = '';
      top.append(segCtl([['journal', '手账'], ['ach', '成就'], ['roles', '角色'], ['report', '报告']], ui.view, (k) => { ui.view = k; rerender(); }), bar);
      paintBar();
      body.innerHTML = '';
      const A = Stats.get();
      if (ui.view === 'journal') {
        body.append(summary);
        viewJournal(body, rerender);
      }
      else if (!A) body.append(box([note('读取中…', { padding: '10px 0' })]));
      else if (ui.view === 'roles') viewRoles(body, A, rerender);
      else if (ui.view === 'ach') viewAch(body, A, rerender);
      else viewReport(body, A, rerender);
      body.scrollTop = keep ? y : 0;
    };
    cur.rerender = rerender;
    const summary = el('div', { className: 'xfw-now', style: { display: 'flex', flexDirection: 'column', flexShrink: '0' } }, [nowCard(() => page.isConnected)]);
    await Promise.all([Stats.ready(), Ach.load().catch(() => null)]);
    rerender();
    const off = Stats.on((st) => {
      if (!page.isConnected) return off();
      if (st.running) paintBar();
      else if (dpOpen()) paintBar();
      else rerender(true);
    });
    const dpOpen = () => page.style.display === 'none';
    kickScan();
    if (opts.ach) openAchDetail(opts.ach);
    if (opts.api) openApiPage();
    if (opts.batch) openBatchPage(back);
  }

  // ---------- 手账最上面的陪伴小结 ----------
  function nowCard(alive) {
    const card = el('div', {
      className: 'xfw-boxrow xfw-compcard',
      onclick: () => { ui.view = 'report'; cur?.rerender?.(); },
      style: { flexDirection: 'column', alignItems: 'stretch', gap: '8px', cursor: 'pointer' },
    }, [note('读取中…', { textAlign: 'left', padding: '4px 0' })]);
    const paint = () => {
      if (!alive()) return false;
      const st = Stats.state();
      const A = st.running ? Stats.peek() : Stats.get(); // 翻记录的时候不反复重算，先用上一次的结果
      card.innerHTML = '';
      const progress = st.running ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, [
        el('div', { textContent: Ach.cfg().scanned ? `正在更新… ${st.done} / ${st.total}` : `第一次要把以前的聊天记录翻一遍… ${st.done} / ${st.total} 个角色`, style: { fontSize: '0.75em', opacity: '0.7' } }),
        el('div', { style: { height: '4px', borderRadius: '2px', background: 'rgba(127, 127, 127, 0.18)' } }, [el('div', { style: { width: `${st.total ? (st.done / st.total) * 100 : 0}%`, height: '100%', borderRadius: '2px', background: ACC } })]),
      ]) : null;
      if (!A || (!A.sortedDays.length && (st.running || !Ach.cfg().scanned))) {
        card.append(note(st.running ? '正在算你们一起聊了多久…' : '读取中…', { textAlign: 'left', padding: '2px 0' }));
        if (progress) card.append(progress);
        return true;
      }
      const today = dayNo(Date.now());
      const D = A.days.get(today);
      const now = new Date();
      const m0 = dayOf(now.getFullYear(), now.getMonth(), 1);
      let active = 0;
      for (let d = m0; d <= today; d++) if (A.days.has(d)) active++;
      card.append(
        headline('今天陪你', clip(A.union, dayStart(today), dayStart(today + 1)), `🔥 ${streakNow(A)}`, '连续天数'),
        chipRow([`本月第 ${active} 天`, `今天 ${fmtNum(D ? D.n : 0)} 条`, `最高 ${fmtNum(A.maxFloor)} 楼`]),
      );
      if (progress) card.append(progress);
      const recent = Object.entries(Ach.unlocked()).sort((x, y) => y[1][0] - x[1][0]).slice(0, 3).map(([id]) => Ach.item(id)).filter(Boolean);
      const foot = el('div', { className: 'xfw-recentach', style: { borderTop: `1px dashed ${BD}`, paddingTop: '6px' } }, [el('div', { textContent: '最近解锁', style: { fontSize: '0.78em', opacity: '0.65', marginBottom: '5px' } })]);
      if (recent.length) {
        foot.append(el('div', { style: { display: 'flex', justifyContent: 'space-around', gap: '4px' } }, recent.map((it) => el('div', {
          onclick: (ev) => { ev.stopPropagation(); openAchDetail(it.id); },
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px', flex: '1', minWidth: '0' },
        }, [badgeEl(it, { got: true, size: '42px' }), el('div', { textContent: it.name, style: { fontSize: '10.5px', lineHeight: '1.2', textAlign: 'center', opacity: '0.85', width: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } })]))));
      } else {
        foot.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px' } }, [
          el('div', { style: { width: '34px', height: '34px', borderRadius: '50%', border: `2px dashed ${BD}`, flexShrink: '0', opacity: '0.6', display: 'flex', alignItems: 'center', justifyContent: 'center' } }, ['✦']),
          el('div', { textContent: '暂未解锁新成就，去多和他聊聊吧～', style: { fontSize: '0.85em', opacity: '0.7' } }),
        ]));
      }
      card.append(foot);
      return true;
    };
    (async () => {
      await Promise.all([Stats.ready(), Ach.load().catch(() => null)]);
      paint();
      const off = Stats.on(() => {
        if (!paint()) off();
      });
      kickScan();
    })().catch((e) => {
      card.innerHTML = '';
      card.append(note('陪伴统计没算出来：' + errText(e), { textAlign: 'left' }));
    });
    return card;
  }
  // 「今天」页的两个小格要用的：连着来了几天、最近点亮的成就。fn 返回 false 就不再叫它
  function brief(fn) {
    const go = () => {
      const st = Stats.state();
      let A = null;
      try {
        A = st.running ? Stats.peek() : Stats.get();
      } catch (e) { /* 还没算好 */ }
      const last = Object.entries(Ach.unlocked()).sort((x, y) => y[1][0] - x[1][0]).map(([id]) => Ach.item(id)).filter(Boolean)[0];
      return fn({ streak: A && (A.sortedDays.length || !st.running) ? streakNow(A) : null, ach: last || null });
    };
    (async () => {
      await Promise.all([Stats.ready(), Ach.load().catch(() => null)]);
      if (go() === false) return;
      const off = Stats.on(() => {
        if (go() === false) off();
      });
      kickScan();
    })().catch((e) => console.warn('[工作台] 陪伴统计', e));
  }

  return { mount, brief, open: openCompanion, openAchDetail, openApiPage, apiSettings };
})();

// ==========================================================
//  入口：☰ 菜单（放在「管理聊天文件」下面）+ 扩展设置里的一块
// ==========================================================
// ==========================================================
//  小兔布局：一个开关把酒馆的聊天界面整个换掉（设置 → 聊天布局）
//  · 只加自己的一张样式表和几个小元件（顶栏、＋、小兔、重写），酒馆原来的东西都还在页面里，关掉就原样回来
//  · 酒馆的美化先歇着：颜色、字体都用工作台现在这套皮肤的；不改她存着的美化和设置
//  · 输入助手、快速回复那一行留在输入框上面横着滑；QR 助手的小火箭留在发送键旁边；别的扩展塞进输入栏的按钮也都照样显示
//  · 设置存在 localStorage 的 xfw_shell，只管这台设备
// ==========================================================
Object.assign(ICO, {
  back: 'M14.500 5 7.500 12l7 7',
  plug: 'M9 3.500V8M15 3.500V8M6.500 8h11v3.500a5.500 5.500 0 0 1-11 0ZM12 17v3.500',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM10.400 4h3.200l.5 2.300 1.700 1 2.200-.7 1.600 2.800-1.700 1.600v2l1.700 1.600-1.600 2.800-2.200-.7-1.700 1-.5 2.300h-3.200l-.5-2.300-1.700-1-2.200.7L4.400 14.600 6.100 13v-2L4.400 9.400 6 6.600l2.200.7 1.700-1Z',
  letter: 'M5.500 19 11.300 5h1.400l5.800 14M8 14h8',
  blocks: 'M4 13.500h6.500V20H4ZM13.500 13.500H20V20h-6.500ZM8.700 4h6.500v6.500H8.700Z',
  redo: 'M19 12.500a7 7 0 1 1-2.100-5.500L19 9M19 4.500V9h-4.500',
  copy: 'M9 9h10.500v10.500H9ZM15 9V4.500H4.500V15H9',
  send: 'M20 4 3.500 10.500l6.500 3 3 6.500ZM20 4 10 13.500',
  layout: 'M4 5h16v14H4ZM4 9.500h16M4 15h16',
  zoom: 'M4.500 9V4.500H9M15 4.500h4.500V9M19.500 15v4.500H15M9 19.500H4.500V15',
});
const SHELL_CSS = String.raw`
/* ---------- 颜色：全站的主题变量都换成工作台皮肤的 ---------- */
html[data-xfs] {
  --SmartThemeBodyColor: var(--xfs-text) !important; --SmartThemeEmColor: var(--xfs-dim) !important; --SmartThemeUnderlineColor: var(--xfs-quote) !important;
  --SmartThemeQuoteColor: var(--xfs-quote) !important; --SmartThemeBlurTintColor: var(--xfs-bg) !important; --SmartThemeChatTintColor: var(--xfs-bg) !important;
  --SmartThemeUserMesBlurTintColor: var(--xfs-soft) !important; --SmartThemeBotMesBlurTintColor: transparent !important; --SmartThemeBorderColor: var(--xfs-line) !important;
  --SmartThemeShadowColor: transparent !important; --blurStrength: 0 !important; --SmartThemeBlurStrength: 0px !important; --shadowWidth: 0 !important;
  --black30a: var(--xfs-t05) !important; --black50a: var(--xfs-t08) !important; --black60a: var(--xfs-t08) !important; --black70a: var(--xfs-t12) !important; --black90a: var(--xfs-t12) !important;
  --white20a: var(--xfs-t08) !important; --white30a: var(--xfs-t12) !important; --white50a: var(--xfs-t40) !important; --white60a: var(--xfs-t40) !important; --white70a: var(--xfs-dim) !important; --white100: var(--xfs-text) !important;
  --grey30a: var(--xfs-t05) !important; --grey5020a: var(--xfs-t05) !important; --grey5050a: var(--xfs-t12) !important; --grey7070a: var(--xfs-dim) !important; --greyCAIbg: var(--xfs-bg) !important; --ivory: var(--xfs-text) !important;
  --mainFontFamily: var(--xfs-ui) !important; --sheldWidth: 100vw !important;
  color-scheme: var(--xfs-scheme);
}
html[data-xfs], html[data-xfs] body { background: var(--xfs-bg) !important; color: var(--xfs-text); text-shadow: none !important; }
html[data-xfs] :is(#bg1, #bg_custom) { display: none !important; }
html[data-xfs] :is(#top-bar, #chat, #send_form, #sheld, #character_popup, #world_popup, .drawer-content, .options-content, .list-group, .popup, #floatingPrompt, #cfgConfig, #logprobsViewer, #movingDivs > div) { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; text-shadow: none !important; }
html[data-xfs] #toast-container > div { border-radius: 14px; opacity: 1; box-shadow: 0 6px 24px rgba(0,0,0,.14) !important; }

/* ---------- 原来的抽屉：铺满一页，跟着皮肤走 ---------- */
html[data-xfs] #top-settings-holder > .drawer > .drawer-content { background: var(--xfs-bg) !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
html[data-xfs] #top-settings-holder > .drawer > .drawer-content, html[data-xfs] :is(#world_popup, #world_popup_entries_list) { overflow-x: hidden !important; overscroll-behavior-x: none; } html[data-xfs] #WorldInfo > *, html[data-xfs] #world_popup > * { max-width: 100%; box-sizing: border-box; }
html[data-xfs] #top-settings-holder > .drawer > .drawer-content.openDrawer { height: calc(var(--doc-height, 100dvh) - var(--topBarBlockSize)) !important; max-height: none !important; padding: 12px 14px 24px; box-sizing: border-box; }
html[data-xfs] .menu_button { background: var(--xfs-btn); border: 1px solid var(--xfs-line); border-radius: 10px; color: var(--xfs-text); filter: none; }
html[data-xfs] :is(.text_pole, textarea.text_pole, select.text_pole) { background: var(--xfs-input); border: 1px solid var(--xfs-line); border-radius: 10px; color: var(--xfs-text); }
html[data-xfs] { --SmartThemeCheckboxTickColor: var(--xfs-on) !important; }
html[data-xfs] input[type="checkbox"] { background-color: var(--xfs-input); border: 1px solid var(--xfs-t40); filter: none; } html[data-xfs] input[type="checkbox"]:checked { background-color: var(--xfs-accent); border-color: var(--xfs-accent); }
html[data-xfs] input[type="checkbox"]::before { box-shadow: inset 1em 1em var(--xfs-on); }
html[data-xfs] input[type="range"] { background: var(--xfs-line); } html[data-xfs] input[type="range"]::-webkit-slider-thumb { background: var(--xfs-accent); box-shadow: none; }
html[data-xfs] :is(.inline-drawer-toggle.inline-drawer-header, .standoutHeader) { background: var(--xfs-soft) !important; background-image: none !important; border: 1px solid var(--xfs-line); border-radius: 12px; padding: 7px 11px; }
html[data-xfs] .popup { background: var(--xfs-bg); border: 1px solid var(--xfs-line); border-radius: 20px; box-shadow: 0 12px 40px rgba(0,0,0,.18); }

/* ---------- 顶栏 ---------- */
html[data-xfs="mini"] { --xfs-bar: 52px; --topBarBlockSize: var(--xfs-bar) !important; }
html[data-xfs="mini"] #top-bar, html[data-xfs="mini"] #top-settings-holder > .drawer > .drawer-toggle { display: none !important; }
html[data-xfs="mini"] #top-settings-holder { height: 0 !important; background: none !important; border: 0 !important; }
html[data-xfs="native"] { --xfs-bar: var(--topBarBlockSize); }
html[data-xfs="native"] #top-bar { background: var(--xfs-bg) !important; box-shadow: none !important; border-bottom: 1px solid var(--xfs-line) !important; border-radius: 0 !important; }
html[data-xfs="native"] #top-settings-holder { background: none !important; }
html[data-xfs="native"] .drawer-icon { color: var(--xfs-text); filter: none; }
#xfs-bar { position: fixed; top: 0; left: 0; right: 0; height: 52px; z-index: 3010; display: flex; align-items: center; gap: 2px; padding: 0 6px 0 2px; box-sizing: border-box; background: var(--xfs-bg); border-bottom: 1px solid var(--xfs-line); color: var(--xfs-text); font-family: var(--xfs-ui); transition: transform .34s var(--xfs-smooth); will-change: transform; -webkit-user-select: none; user-select: none; }
#xfs-bar .xfs-ib { width: 42px; height: 46px; display: flex; align-items: center; justify-content: center; flex: none; cursor: pointer; position: relative; -webkit-tap-highlight-color: transparent; }
#xfs-bar .xfs-ib svg { width: 23px; height: 23px; } #xfs-bar .xfs-ib .xfw-ico { display: flex; }
#xfs-bar .xfs-who { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; height: 46px; cursor: pointer; -webkit-tap-highlight-color: transparent; }
#xfs-bar .xfs-who img { width: 34px; height: 34px; border-radius: 10px; object-fit: cover; flex: none; background: var(--xfs-soft); }
#xfs-bar .xfs-nm { min-width: 0; line-height: 1.3; }
#xfs-bar .xfs-nm b, #xfs-bar .xfs-nm small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#xfs-bar .xfs-nm b { font-size: 15.5px; font-weight: 600; } #xfs-bar .xfs-nm small { font-size: 11.5px; opacity: .55; }
#xfs-bar .xfs-dot { position: absolute; top: 12px; right: 8px; width: 7px; height: 7px; border-radius: 50%; background: #d8453e; }
.xfs-bun { width: 27px; height: 27px; display: block; background: currentColor; -webkit-mask: var(--xfs-bunny) center / contain no-repeat; mask: var(--xfs-bunny) center / contain no-repeat; }
html[data-xfs="native"] #xfs-bar { display: none; }

/* 「···」：竖着一列 / 横着一排 */
#xfs-veil { position: fixed; inset: 0; z-index: 3008; background: transparent; }
:is(#xfs-more, #xfs-more-out) { position: fixed; z-index: 3009; font-family: var(--xfs-ui); color: var(--xfs-text); background: var(--xfs-bg); border: 1px solid var(--xfs-line); }
:is(#xfs-more, #xfs-more-out) .xfs-mi { display: flex; align-items: center; cursor: pointer; position: relative; -webkit-tap-highlight-color: transparent; }
:is(#xfs-more, #xfs-more-out) .xfs-mi svg { width: 21px; height: 21px; display: block; } :is(#xfs-more, #xfs-more-out) .xfs-mi i { font-size: 17px; width: 21px; text-align: center; font-style: normal; } :is(#xfs-more, #xfs-more-out) .xfs-mi i.xfw-ico { display: flex; }
:is(#xfs-more, #xfs-more-out) .xfs-mi.warn::after { content: ''; position: absolute; width: 6px; height: 6px; border-radius: 50%; background: #d8453e; }
:is(#xfs-more, #xfs-more-out).col { top: 56px; right: 8px; border-radius: 18px; padding: 6px 0; min-width: 172px; max-height: calc(100dvh - 90px); overflow-y: auto; box-shadow: 0 10px 34px rgba(0,0,0,.14); transform-origin: calc(100% - 20px) 0; }
:is(#xfs-more, #xfs-more-out).col .xfs-mi { gap: 14px; padding: 11px 18px; font-size: 14.5px; } :is(#xfs-more, #xfs-more-out).col .xfs-mi.warn::after { left: 36px; top: 10px; }
:is(#xfs-more, #xfs-more-out).col .xfs-mi.sep { border-top: 1px solid var(--xfs-line); margin-top: 6px; padding-top: 13px; opacity: .7; }
:is(#xfs-more, #xfs-more-out).bare .xfs-mi > span { display: none; }
:is(#xfs-more, #xfs-more-out).col.bare { min-width: 0; padding: 5px 0; border-radius: 24px; } :is(#xfs-more, #xfs-more-out).col.bare .xfs-mi { width: 48px; height: 46px; padding: 0; justify-content: center; } :is(#xfs-more, #xfs-more-out).col.bare .xfs-mi.warn::after { left: 31px; top: 11px; } :is(#xfs-more, #xfs-more-out).col.bare .xfs-mi.sep { margin-top: 4px; padding-top: 4px; }
:is(#xfs-more, #xfs-more-out).row { top: 52px; left: 0; right: 0; border-width: 0 0 1px; display: flex; overflow-x: auto; padding: 8px 6px 9px; gap: 0; scrollbar-width: none; }
:is(#xfs-more, #xfs-more-out).row::-webkit-scrollbar { display: none; }
:is(#xfs-more, #xfs-more-out).row .xfs-mi { flex: 1 0 58px; flex-direction: column; gap: 5px; font-size: 11px; white-space: nowrap; padding: 4px 2px; } :is(#xfs-more, #xfs-more-out).row .xfs-mi.warn::after { top: 2px; right: 18px; }
:is(#xfs-more, #xfs-more-out).row.bare { padding: 3px 4px; } :is(#xfs-more, #xfs-more-out).row.bare .xfs-mi { flex: 1 0 36px; height: 44px; padding: 0; justify-content: center; } :is(#xfs-more, #xfs-more-out).row.bare .xfs-mi.warn::after { top: 9px; right: 6px; }
@keyframes xfs-pop { from { opacity: 0; transform: scale(.94); } } @keyframes xfs-down { from { opacity: 0; transform: translateY(-8px); } } @keyframes xfs-up { from { transform: translateY(30px); opacity: 0; } }

/* ---------- 聊天区 ---------- */
html[data-xfs] #sheld { top: 0 !important; left: 0 !important; margin: 0 !important; width: 100vw !important; max-width: none !important; height: var(--doc-height, 100dvh) !important; max-height: none !important; overflow: hidden !important; }
html[data-xfs] #chat { flex: 1 1 auto; height: 100%; max-height: none !important; box-sizing: border-box; background: transparent !important; border: 0 !important; border-radius: 0 !important; padding: calc(var(--xfs-bar) + 14px) 18px calc(var(--xfs-form, 110px) + 18px) !important; scrollbar-width: none; }
html[data-xfs] #chat::-webkit-scrollbar { display: none; } html[data-xfs-fab="always"] #chat { padding-bottom: calc(var(--xfs-form, 110px) + 66px) !important; }
html[data-xfs] #chat[data-tt-text-focus]:focus-within { padding-bottom: 24px !important; }
html[data-xfs] #form_sheld { position: absolute !important; left: 0; right: 0; bottom: 0; width: auto; margin: 0 !important; padding: 0 10px 10px; box-sizing: border-box; background: linear-gradient(transparent, var(--xfs-bg) 16px); transition: transform .34s var(--xfs-smooth); }
html[data-xfs-hide] #xfs-bar { transform: translateY(-105%); } html[data-xfs="native"] :is(#top-bar, .drawer-toggle) { transition: transform .26s ease; } html[data-xfs="native"][data-xfs-hide] :is(#top-bar, #top-settings-holder > .drawer > .drawer-toggle) { transform: translateY(-130%); } html[data-xfs-hide] #form_sheld { transform: translateY(110%); pointer-events: none; }
#xfs-fab { position: fixed; right: 14px; bottom: var(--xfs-fb, 22px); touch-action: none; width: 46px; height: 46px; border-radius: 50%; z-index: 3000; display: flex; align-items: center; justify-content: center; color: var(--xfs-text); background: var(--xfs-bg); border: 1px solid var(--xfs-line); box-shadow: 0 4px 16px rgba(0,0,0,.08); opacity: 0; pointer-events: none; transform: scale(.8); transition: opacity .2s, transform .46s var(--xfs-spring), bottom .34s var(--xfs-smooth); cursor: pointer; -webkit-tap-highlight-color: transparent; }
html[data-xfs-fab="scroll"][data-xfs-read] #xfs-fab, html[data-xfs-fab="always"] #xfs-fab { opacity: 1; pointer-events: auto; transform: none; }
html[data-xfs-menu] #xfs-fab { opacity: 0 !important; pointer-events: none !important; } html[data-xfs]:not([data-xfs-hide]) #xfs-fab { bottom: max(var(--xfs-fb, 22px), calc(var(--xfs-form, 110px) + 10px)); }
html[data-xfs-fabside="l"] #xfs-fab { right: auto; left: 14px; } #xfs-fab.drag { transition: none; box-shadow: 0 10px 26px rgba(0,0,0,.18); scale: 1.08; } #xfs-fab.snap { transition: none; }

/* ---------- 楼层 ---------- */
html[data-xfs] #chat .mes { background: transparent !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; margin: 0 auto !important; padding: 0 0 8px !important; width: 100%; max-width: 720px; box-sizing: border-box; display: block; color: var(--xfs-text); }
html[data-xfs] #chat .mes.selected { background: color-mix(in srgb, #d8453e 14%, transparent) !important; border-radius: 12px !important; }
html[data-xfs] #chat .mes_block { width: 100%; padding: 0 !important; margin: 0; overflow: visible; display: flex; flex-direction: column; align-items: stretch; box-sizing: border-box; }
html[data-xfs] #chat .mes_text { font-family: var(--xfs-font) !important; font-size: var(--xfs-size) !important; line-height: var(--xfs-lh) !important; color: var(--xfs-text) !important; padding: 0 !important; margin: 0; max-width: 100%; min-height: 0; letter-spacing: .01em; }
html[data-xfs] #chat .mes_text > p { margin: 0 0 .62em; } html[data-xfs] #chat .mes_text > p:last-child { margin-bottom: 0; }
html[data-xfs-indent] #chat .mes_text > p { text-indent: 2em; } html[data-xfs-indent] #chat .mes_text > p:has(> :is(img, video, iframe, div)) { text-indent: 0; }
html[data-xfs] #chat .mes_text :is(em, i) { font-style: normal; }
html[data-xfs] #chat .mes[is_system="true"] .mes_text { opacity: .5; }
html[data-xfs] #chat .mes[is_user="true"] .mes_text:not(:has(textarea)) { align-self: flex-end; width: fit-content; max-width: 86%; padding: 9px 14px !important; background: var(--xfs-soft); border: 1px solid var(--xfs-line); border-radius: 18px 18px 5px 18px; line-height: 1.75 !important; }
html[data-xfs-indent] #chat .mes[is_user="true"] .mes_text > p { text-indent: 0; }
html[data-xfs] #chat .mes_reasoning_details { margin: 0 0 10px; order: 1; } html[data-xfs] #chat .mes_reasoning_summary { opacity: .6; font-family: var(--xfs-ui); font-size: 13px; }
html[data-xfs] #chat .mes_reasoning { background: var(--xfs-soft); border-radius: 12px; border: 0; padding: 10px 12px; font-size: 14px; }
html[data-xfs] #chat .mes_text { order: 2; } html[data-xfs] #chat :is(.mes_tool_calls, .mes_media_wrapper, .mes_file_wrapper, .mes_bias) { order: 3; }
html[data-xfs] #chat .mes.xfs-away :is(*, *::before, *::after) { animation-play-state: paused !important; }
/* 名字和头像 */
html[data-xfs] #chat :is(.mes_timer, .tokenCounterDisplay, .mes_generation_info, .timestamp-icon) { display: none !important; }
html[data-xfs] #chat .mesAvatarWrapper { display: none; } html[data-xfs] #chat .mes_header_info { display: none !important; }
html[data-xfs-head="name"] #chat .mes_header_info, html[data-xfs-head="avatar"] #chat .mes_header_info, html[data-xfs-group] #chat .mes_header_info { display: flex !important; margin: 0 0 6px; font-family: var(--xfs-ui); }
html[data-xfs] #chat .name_text { font-size: 14px; font-weight: 600; } html[data-xfs] #chat .timestamp { opacity: .45; font-size: 11px; font-weight: 400; }
html[data-xfs] #chat .mes[is_user="true"] .mes_header_info { justify-content: flex-end; }
html[data-xfs-head="avatar"] #chat .mesAvatarWrapper { display: block; position: absolute; left: 0; top: 0; padding: 0; margin: 0; }
html[data-xfs-head="avatar"] #chat .mes[is_user="true"] .mesAvatarWrapper { left: auto; right: 0; }
html[data-xfs-head="avatar"] #chat .mesAvatarWrapper :is(.avatar, .avatar img) { width: 34px !important; height: 34px !important; border-radius: 10px !important; border: 0 !important; box-shadow: none !important; margin: 0; object-fit: cover; }
html[data-xfs-head="avatar"] #chat .mesIDDisplay { display: none; }
html[data-xfs-head="avatar"] #chat .mes_header_info { min-height: 34px; align-items: center; padding-left: 44px; margin-bottom: 10px; } html[data-xfs-head="avatar"] #chat .mes[is_user="true"] .mes_header_info { padding: 0 44px 0 0; }
/* 楼层按钮 */
html[data-xfs-acts="bottom"] #chat .ch_name { display: contents; }
html[data-xfs-acts="bottom"] #chat .mes_header_info { order: 0; } html[data-xfs-acts="bottom"] #chat .mes_edit_buttons { order: 9; }
html[data-xfs-acts="bottom"] #chat .mes_buttons { order: 8; justify-content: flex-start; flex-wrap: wrap; margin: 5px 0 12px -7px; }
html[data-xfs-acts="bottom"] #chat .mes[is_user="true"] .mes_buttons { justify-content: flex-end; margin-right: -5px; opacity: .75; }
html[data-xfs-acts="native"] #chat .ch_name { display: flex; justify-content: flex-end; align-items: center; min-height: 0; } html[data-xfs-acts="native"] #chat .mes_header_info { flex: 1; } html[data-xfs-acts="native"] #chat .mes_buttons { margin: 0 -5px 4px 0; }
html[data-xfs-acts="native"] #chat .ch_name:has(.extraMesButtons.visible) { flex-wrap: wrap; } html[data-xfs-acts="native"] #chat .mes_buttons:has(.extraMesButtons.visible) { flex: 1 0 100%; flex-wrap: wrap; justify-content: flex-end; margin-right: 0; } html[data-xfs-acts="native"] #chat .extraMesButtons.visible { flex-basis: 100%; margin-left: 0 !important; }
html[data-xfs-acts="native"][data-xfs-head="avatar"] #chat .mes[is_user="true"] .ch_name { padding-right: 44px; } html[data-xfs-acts="native"][data-xfs-head="avatar"] #chat .mes[is_user="true"] .mes_header_info { padding-right: 6px; }
html[data-xfs-acts="native"] #chat .mes { padding-bottom: 20px !important; } html[data-xfs-acts="native"] #chat .last_mes.swipes_visible, html[data-xfs-acts="native"] #chat .last_mes.last_swipe { padding-bottom: 44px !important; }
html[data-xfs-acts="native"] #chat .swipe_left { left: auto; right: 62px; bottom: 8px; width: 28px; height: 28px; font-size: 13px; display: flex; } html[data-xfs-acts="native"] #chat .swipeRightBlock { right: -4px; bottom: 8px; flex-direction: row-reverse; align-items: center; gap: 0; }
html[data-xfs-acts="native"] #chat .swipe_right { position: static; width: 28px; height: 28px; font-size: 13px; } html[data-xfs-acts="native"] #chat .swipes-counter { margin: 0; height: 28px; align-items: center; padding: 0; min-width: 34px; }
html[data-xfs] #chat .mes_buttons { gap: 4px; padding: 0; overflow: visible; align-items: center; font-size: 15px; }
html[data-xfs] #chat .mes_button { width: 34px; height: 30px; line-height: 30px; padding: 0; text-align: center; opacity: .5; filter: none; color: var(--xfs-text); box-sizing: border-box; }
html[data-xfs] #chat .mes_buttons :is(.mes_copy, .mes_edit, .extraMesButtonsHint, .xfs-re) { display: flex; align-items: center; justify-content: center; }
html[data-xfs] #chat .extraMesButtons { order: 1; display: flex; padding: 0; overflow: visible; } html[data-xfs] #chat .mes_edit { order: 2; } html[data-xfs] #chat .xfs-re { order: 3; } html[data-xfs] #chat .mes_bookmark { order: 4; }
html[data-xfs] #chat .extraMesButtons:not(.visible) > :not(.mes_copy) { display: none; }
html[data-xfs] #chat .extraMesButtonsHint { order: 9; display: flex !important; opacity: .5 !important; }
html[data-xfs-acts="bottom"] #chat .mes:not([is_user="true"]) .extraMesButtonsHint { margin-left: auto; margin-right: -5px; }
html[data-xfs] #chat .extraMesButtons.visible { order: -1; flex: 0 0 calc(100% - 7px); display: grid; grid-template-columns: repeat(auto-fill, minmax(66px, 1fr)); gap: 4px 0; margin: 2px 0 8px 7px; padding: 10px 6px; box-sizing: border-box; background: var(--xfs-soft); border: 1px solid var(--xfs-line); border-radius: 16px; }
html[data-xfs] #chat .extraMesButtons.visible > .mes_button { width: auto; height: 50px; line-height: 1; padding: 5px 0 0; opacity: .85; font-size: 16px; } html[data-xfs] #chat .extraMesButtons.visible > .mes_copy { display: block; }
html[data-xfs] #chat .extraMesButtons.visible > .mes_button::before { display: block; margin: 0 auto 8px; } html[data-xfs] #chat .extraMesButtons.visible > .mes_copy::before { width: 17px; height: 17px; }
html:not([data-xfs-acttext]) #chat .extraMesButtons.visible { grid-template-columns: repeat(auto-fit, minmax(40px, 1fr)); padding: 4px 6px; border-radius: 999px; } html:not([data-xfs-acttext]) #chat .extraMesButtons.visible > .mes_button { height: 38px; line-height: 38px; padding: 0; } html:not([data-xfs-acttext]) #chat .extraMesButtons.visible > .mes_button::before { margin: 0 auto; } html:not([data-xfs-acttext]) #chat .extraMesButtons.visible > .mes_copy::before { margin-top: 10px; }
html[data-xfs-acttext] #chat .extraMesButtons.visible > .mes_button::after { content: attr(title); display: block; font: 400 11px/1.3 var(--xfs-ui); max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
%LABELS%
%ICONS%
/* 翻页：‹ 2/3 › 跟按钮排在一行 */
html[data-xfs-acts="bottom"] #chat .swipe_left { left: auto; right: 98px; bottom: 21px; width: 28px; height: 28px; font-size: 13px; display: flex; }
html[data-xfs-acts="bottom"] #chat .swipeRightBlock { right: 36px; bottom: 21px; flex-direction: row-reverse; align-items: center; gap: 0; }
html[data-xfs-acts="bottom"] #chat .swipe_right { position: static; width: 28px; height: 28px; font-size: 13px; } html[data-xfs-acts="bottom"] #chat .swipes-counter { margin: 0; height: 28px; align-items: center; padding: 0; min-width: 34px; }
html[data-xfs] #chat :is(.swipe_left, .swipe_right, .swipes-counter) { font-family: var(--xfs-ui); opacity: .55; } html[data-xfs] #chat :is(.swipe_left, .swipe_right) { font-family: "Font Awesome 6 Free", FontAwesome; }
/* 酒馆选了「文档」样式时，它会再缩进、藏按钮：这里不用 */
html[data-xfs] body.documentstyle #chat .mes .mes_block { margin: 0 !important; padding: 0 !important; } html[data-xfs] body.documentstyle #chat .mes .mes_text { margin-left: 0; margin-right: 0; } html[data-xfs] body.documentstyle #chat .mes[is_user="true"] .mes_text { margin-left: auto; }
html[data-xfs] body.documentstyle #chat .mes .mes_block .ch_name .mes_buttons { display: flex !important; } html[data-xfs] body.documentstyle #chat .last_mes .swipe_left { left: auto !important; }
html[data-xfs-acts="bottom"] body.documentstyle #chat .mes_block .ch_name { display: contents !important; }
html[data-xfs] #chat .mes_text { touch-action: manipulation; } html[data-xfs] #chat .mes.xfs-noselect :not(textarea) { -webkit-user-select: none !important; user-select: none !important; }
/* 输入框放大写：TT 在窄屏上把外边距清零了，会贴着左上角 */
html[data-xfs] .tt-chat-input-editor { --tt-chat-input-editor-margin: 12px; --tt-chat-input-editor-height: calc(100dvh - 24px); margin: auto; border: 1px solid var(--xfs-line); border-radius: 22px; background: var(--xfs-bg); color: var(--xfs-text); box-shadow: 0 16px 48px rgba(0,0,0,.16); -webkit-backdrop-filter: none; backdrop-filter: none; text-shadow: none; }
html[data-xfs] .tt-chat-input-editor[open] { animation: xfs-pop .42s var(--xfs-spring); } @keyframes xfs-pop { from { transform: scale(.94); opacity: 0; } 40% { opacity: 1; } to { transform: none; } }
html[data-xfs] .tt-chat-input-editor::backdrop { background: rgba(0,0,0,.28); -webkit-backdrop-filter: none; backdrop-filter: none; }
html[data-xfs] .tt-chat-input-editor__header { min-height: 54px; padding: 6px 8px 6px 18px; border-bottom: 0; background: transparent; } html[data-xfs] .tt-chat-input-editor__title { font-family: var(--xfs-ui); font-size: 15.5px; opacity: 1; }
html[data-xfs] .tt-chat-input-editor__button.menu_button { width: 40px; min-width: 40px; height: 40px; border: 0; border-radius: 50%; background: transparent; color: var(--xfs-text); filter: none; box-shadow: none; outline: none; font-size: 15px; } html[data-xfs] .tt-chat-input-editor__button--send.menu_button { background: var(--xfs-accent); color: var(--xfs-on); }
html[data-xfs] .tt-chat-input-editor .tt-chat-input-editor__textarea { padding: 8px 18px 18px; font-family: var(--xfs-font); font-size: max(16px, var(--xfs-size)); line-height: 1.8; color: var(--xfs-text); background: var(--xfs-bg); border: 0; border-radius: 0; box-shadow: none; }
/* 改楼层 */
html[data-xfs] #chat .mes:has(.edit_textarea) :is(.swipe_left, .swipeRightBlock) { display: none; }
html[data-xfs] #chat .edit_textarea, html[data-xfs] #chat .reasoning_edit_textarea { background: var(--xfs-input); color: var(--xfs-text); border: 1px solid var(--xfs-line); border-radius: 14px; padding: 12px 14px; font-family: var(--xfs-font); font-size: max(16px, var(--xfs-size)); line-height: 1.8; max-height: var(--xfs-edit, 62dvh); resize: none; overflow-y: auto; overscroll-behavior: contain; box-sizing: border-box; width: 100%; }
html[data-xfs] #chat .reasoning_edit_textarea { max-height: 32dvh; }
html[data-xfs="mini"][data-xfs-edit] #xfs-bar { transform: translateY(-105%); } html[data-xfs-edit] #xfs-fab { opacity: 0 !important; pointer-events: none !important; }
html[data-xfs-acts="bottom"] #chat .mes_edit_buttons { position: static; float: none; align-self: flex-end; margin: 8px 0 12px; padding: 5px 7px; gap: 5px; background: var(--xfs-bg); border: 1px solid var(--xfs-line); border-radius: 999px; filter: none; box-shadow: 0 4px 16px rgba(0,0,0,.08); }
html[data-xfs] #chat .mes_edit_buttons .menu_button { opacity: .85; width: 32px; height: 32px; margin: 0; border: 0; border-radius: 50%; background: transparent; font-size: 14px; aspect-ratio: auto; }
html[data-xfs] #chat .mes_edit_buttons .mes_edit_done { background: var(--xfs-accent); color: var(--xfs-on); opacity: 1; order: 9; } html[data-xfs] #chat .mes_edit_buttons .mes_edit_cancel { order: 8; }

/* ---------- 输入栏 ---------- */
html[data-xfs] #send_form { background: transparent !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; padding: 0 !important; margin: 0 auto; width: 100%; min-width: 0; max-width: 740px; display: flex; flex-direction: column; flex-wrap: nowrap; align-items: stretch; gap: 6px; }
html[data-xfs] #nonQRFormItems { display: flex; align-items: flex-end; gap: 0; padding: 3px 4px; background: var(--xfs-input); border: 1px solid var(--xfs-line); border-radius: 24px; order: 5; box-sizing: border-box; width: 100%; box-shadow: 0 2px 12px rgba(0,0,0,.035); }
html[data-xfs] #nonQRFormItems:focus-within { border-color: var(--xfs-t40); }
html[data-xfs] #send_textarea { background: transparent !important; border: 0 !important; color: var(--xfs-text) !important; font-family: var(--xfs-ui) !important; font-size: 16px !important; line-height: 1.5; padding: 8px 4px !important; margin: 0; min-height: 40px !important; max-height: 36dvh; resize: none; box-shadow: none !important; outline: 0; text-shadow: none; }
html[data-xfs] #send_textarea::placeholder { color: var(--xfs-text); opacity: .35; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
html[data-xfs] #send_form :is(#leftSendForm, #rightSendForm) { display: flex; flex-wrap: nowrap; align-items: center; width: auto; height: auto; min-height: 40px; order: 0; gap: 0; padding: 0; } html[data-xfs] #send_form #rightSendForm { order: 9; }
html[data-xfs] #send_form :is(#leftSendForm, #rightSendForm) > div { width: 38px; height: 40px; margin: 0; padding: 0; opacity: .72; filter: none; color: var(--xfs-text); background-color: transparent; border: 0; font-size: 17px; line-height: 1; align-items: center; justify-content: center; box-sizing: border-box; }
html[data-xfs] #send_form :is(#leftSendForm, #rightSendForm) > div:not(.displayNone, .stscript_btn, .mes_stop, [style*="display: none"], #xfs-plus) { display: flex; }
html[data-xfs] #form_sheld:not(.isExecutingCommandsFromChatInput) #send_form .stscript_btn { display: none; }
html[data-xfs] #send_form #send_but { opacity: 1; width: 40px; } html[data-xfs] #send_form.no-connection #send_but { opacity: .3; }
html[data-xfs-plus] #send_form :is(#options_button, #extensionsMenuButton) { display: none !important; } html:not([data-xfs-plus]) #send_form #xfs-plus { display: none; }
#xfs-plus { display: flex; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: transform .18s; } #xfs-plus.on { transform: rotate(45deg); } #xfs-plus svg { width: 23px; height: 23px; display: block; }
/* 输入框上面那行：输入助手、快速回复，横着滑 */
html[data-xfs] #qr--bar { order: 1 !important; min-width: 0; box-sizing: border-box; display: flex; flex-wrap: nowrap !important; gap: 6px; overflow-x: auto !important; overflow-y: hidden; margin: 0 -10px; padding: 0 12px; width: auto; max-width: none; height: auto; background: none; border: 0; opacity: 1; justify-content: flex-start; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
html[data-xfs] #qr--bar::-webkit-scrollbar { display: none; } html[data-xfs] #qr--bar:not(:has(button, .qr--button, .menu_button)) { display: none; }
html[data-xfs] #qr--bar > .qr--buttons, html[data-xfs] #qr--bar .qr--buttons, html[data-xfs] #qr--bar [id^="script_container_"], html[data-xfs] #input_helper_toolbar { display: flex; flex: 0 0 auto; flex-wrap: nowrap !important; gap: 6px; width: auto !important; margin: 0 !important; padding: 0 !important; opacity: 1; background: none; border: 0; justify-content: flex-start; }
html[data-xfs] #qr--bar .qrq-hidden-by-plugin { display: none !important; }
html[data-xfs] #qr--bar :is(.qr--button, .input-helper-btn, .menu_button, button) { flex: none; width: auto; min-width: 36px; height: 32px; margin: 0; padding: 0 11px; border-radius: 999px; border: 1px solid var(--xfs-line); background: var(--xfs-bg); color: var(--xfs-text); font: 400 13.5px/1 var(--xfs-ui); opacity: 1; filter: none; box-shadow: none; white-space: nowrap; display: flex; align-items: center; justify-content: center; }
html[data-xfs-helper="wrap"] #qr--bar { flex-wrap: wrap !important; justify-content: center; overflow: visible !important; gap: 6px; }
html[data-xfs-helper="wrap"] #qr--bar > .qr--buttons, html[data-xfs-helper="wrap"] #qr--bar .qr--buttons, html[data-xfs-helper="wrap"] #qr--bar [id^="script_container_"], html[data-xfs-helper="wrap"] #input_helper_toolbar { flex: 0 1 auto; flex-wrap: wrap !important; justify-content: center; max-width: 100%; }
html[data-xfs] #file_form { order: 2; margin: 0; } html[data-xfs] #file_form .file_attached { background: var(--xfs-soft); border: 1px solid var(--xfs-line); border-radius: 14px; padding: 6px 12px; }
html[data-xfs] #dialogue_del_mes { background: var(--xfs-bg); border: 1px solid var(--xfs-line); border-radius: 18px; padding: 8px 12px; margin-bottom: 6px; }
/* ＋：酒馆的两个菜单并排弹出来 */
html[data-xfs] #options { background: none !important; border: 0 !important; box-shadow: none !important; padding: 0; }
html[data-xfs] .options-content { background: var(--xfs-bg) !important; border: 1px solid var(--xfs-line) !important; border-radius: 18px !important; box-shadow: 0 10px 34px rgba(0,0,0,.14) !important; color: var(--xfs-text); font-family: var(--xfs-ui); }
html[data-xfs-plus] :is(#options, #extensionsMenu) { position: fixed !important; inset: auto auto calc(var(--xfs-form, 110px) + 4px) auto !important; transform: none !important; margin: 0 !important; width: calc(50vw - 14px); max-width: 300px; min-width: 0; z-index: 3020; animation: xfs-grow .42s var(--xfs-spring); transform-origin: 14px 100%; box-sizing: border-box; }
html[data-xfs-plus] #options { left: 10px !important; } html[data-xfs-plus] #extensionsMenu { right: 10px !important; transform-origin: 0 100%; animation-delay: .03s; animation-fill-mode: backwards; }
@keyframes xfs-grow { from { opacity: 0; scale: .55; } 30% { opacity: 1; } to { scale: 1; } }
@media (prefers-reduced-motion: reduce) { html[data-xfs] :is(#options, #extensionsMenu) { animation: none !important; } }
#xfs-more-out { pointer-events: none; }
html[data-xfs-plus] #options > .options-content, html[data-xfs-plus] #extensionsMenu { max-height: 58dvh; overflow-y: auto; padding: 8px 0; width: 100%; box-sizing: border-box; } html[data-xfs-plus] #extensionsMenu { width: calc(50vw - 14px); flex-direction: column; }
html[data-xfs-plus] #options > .options-content::before, html[data-xfs-plus] #extensionsMenu::before { content: '聊天'; display: block; padding: 4px 16px 8px; font-size: 12px; opacity: .5; } html[data-xfs-plus] #extensionsMenu::before { content: '扩展'; }
html[data-xfs] #options a:not(.displayNone, [style*="display: none"]), html[data-xfs] #extensionsMenu .list-group-item { display: flex; align-items: center; gap: 11px; padding: 10px 16px; font-size: 14px; line-height: 1.35; color: var(--xfs-text); border: 0; border-radius: 0; background: none; opacity: 1; white-space: normal; }
html[data-xfs] #options a > i, html[data-xfs] #extensionsMenu .extensionsMenuExtensionButton { width: 18px; font-size: 15px; text-align: center; opacity: .6; flex: none; } html[data-xfs] #options hr { margin: 4px 16px; border: 0; border-top: 1px solid var(--xfs-line); background: none; }

#xfs-veil-plus { position: fixed; inset: 0; z-index: 3019; }
/* 扩展菜单：自带的折成一条 */
html[data-xfs] #extensionsMenu { display: flex; flex-direction: column; } html[data-xfs] #extensionsMenu > *, html[data-xfs] #extensionsMenu > .extension_container > * { order: 5; flex: none; } html[data-xfs] #tauritavern_extensions_menu_shortcuts { display: contents; } html[data-xfs] #tauritavern_extensions_menu_shortcuts > * { order: 5; }
html[data-xfs] #extensionsMenu #xfs-native { order: 1; cursor: pointer; } #xfs-native > .xfw-ico { display: flex; width: 18px; height: 18px; flex: none; opacity: .6; } #xfs-native > .xfw-ico svg { width: 100%; height: 100%; } #xfs-native > span { flex: 1; } #xfs-native > small { opacity: .5; font-size: 12px; } #xfs-native > .xfw-ico:last-child { width: 14px; height: 14px; transition: transform .18s; } html[data-xfs-native] #xfs-native > .xfw-ico:last-child { transform: rotate(180deg); }
html[data-xfs] #extensionsMenu [data-xfs-box], html[data-xfs] #extensionsMenu > .extension_container > [data-xfs-box] { order: 2; } html[data-xfs]:not([data-xfs-native]) #extensionsMenu [data-xfs-box] { display: none !important; }
html[data-xfs-native] #extensionsMenu [data-xfs-box] { background: var(--xfs-soft); } html[data-xfs] #extensionsMenu [id="tauritavern_shortcut_llm-api-logs"]:not([data-xfs-box]) { order: 4; }

/* ---------- 点一下小兔 ---------- */
#xfs-dim { position: fixed; inset: 0; z-index: 9000; background: rgba(0,0,0,.24); display: flex; align-items: flex-end; justify-content: center; font-family: var(--xfs-ui); color: var(--xfs-text); }
#xfs-sheet { width: min(460px, calc(100% - 20px)); max-height: min(82%, 720px); margin-bottom: 10px; box-sizing: border-box; background: var(--xfs-bg); border: 1px solid var(--xfs-line); border-radius: 26px; padding: 16px 18px 14px; display: flex; flex-direction: column; gap: 12px; overflow: hidden; position: relative; touch-action: pan-x pan-y; }
#xfs-sheet::before { content: ''; flex: none; width: 36px; height: 5px; border-radius: 9px; background: var(--xfs-t12); margin: -7px auto -5px; }
#xfs-sheet.xfw-zoomed { height: calc(100% - 20px) !important; max-height: calc(100% - 20px); }
#xfs-sheet .xfs-scroll { overflow-y: auto; overscroll-behavior: contain; min-height: 0; margin: 0 -4px; padding: 0 4px; }
#xfs-sheet .xfs-top { display: flex; align-items: center; gap: 12px; min-height: 44px; } #xfs-sheet .xfs-top img { width: 44px; height: 58px; border-radius: 9px; object-fit: cover; flex: none; background: var(--xfs-soft); }
#xfs-sheet .xfs-top b { font-size: 16px; } #xfs-sheet .xfs-top small { display: block; font-size: 12.5px; opacity: .58; margin-top: 3px; line-height: 1.45; }
#xfs-sheet .xfs-grid { display: grid; grid-template-columns: repeat(4, 1fr); padding: 10px 0 8px; border-top: 1px solid var(--xfs-line); border-bottom: 1px solid var(--xfs-line); } #xfs-sheet .xfs-grid > div { text-align: center; font-size: 12.5px; padding: 6px 0; cursor: pointer; } #xfs-sheet .xfs-grid .xfw-ico { width: 23px; height: 23px; display: flex; margin: 0 auto 7px; }
#xfs-sheet .xfs-ln { display: flex; align-items: center; gap: 12px; padding: 12px 0; font-size: 14.5px; border-bottom: 1px solid var(--xfs-line); cursor: pointer; } #xfs-sheet .xfs-ln:last-child { border-bottom: 0; } #xfs-sheet .xfs-ln > span:nth-last-child(1) { margin-left: auto; opacity: .5; font-size: 13px; flex: none; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#xfs-sheet .xfs-ln img { width: 32px; height: 42px; border-radius: 7px; object-fit: cover; flex: none; } #xfs-sheet .xfs-ln .xfs-lt { min-width: 0; flex: 1; } #xfs-sheet .xfs-ln .xfs-lt small { display: block; opacity: .55; font-size: 12px; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } #xfs-sheet .xfs-ln .xfs-lt b { font-weight: 500; overflow-wrap: anywhere; } #xfs-sheet .xfs-ln.on b { font-weight: 650; }
#xfs-sheet .xfs-pill { flex: none; font-size: 13px; line-height: 1; padding: 8px 14px; border-radius: 999px; background: var(--xfs-t05); cursor: pointer; white-space: nowrap; } #xfs-sheet .xfs-pill.solid { background: var(--xfs-accent); color: var(--xfs-on); } #xfs-sheet .xfs-ln > span.xfs-now:last-child, #xfs-sheet .xfs-ln > span.xfs-pill:last-child { margin-left: auto; opacity: 1; max-width: none; } #xfs-sheet .xfs-ln > span.xfs-now:last-child { opacity: .5; font-size: 13px; }
#xfs-sheet .xfs-gh { display: flex; align-items: center; gap: 10px; min-height: 48px; cursor: pointer; border-top: 1px solid var(--xfs-line); font-size: 14.5px; } #xfs-sheet .xfs-gh.first { border-top: 0; min-height: 34px; font-size: 13px; cursor: default; } #xfs-sheet .xfs-gh.first > span { opacity: .55; } #xfs-sheet .xfs-gh > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } #xfs-sheet .xfs-gh > small { opacity: .5; } #xfs-sheet .xfs-gh > img { width: 26px; height: 26px; border-radius: 50%; object-fit: cover; flex: none; } #xfs-sheet .xfs-gh > .xfw-ico { width: 14px; height: 14px; opacity: .45; transition: transform .34s var(--xfs-spring); } #xfs-sheet .xfs-gh.on > .xfw-ico { transform: rotate(180deg); }
#xfs-sheet .xfs-by { padding: 6px 0 4px; }
#xfs-sheet .xfs-who1 { border-top: 1px solid var(--xfs-line); } #xfs-sheet .xfs-gh.first + .xfs-who1 { border-top: 0; } #xfs-sheet .xfs-who1 > .xfs-ln { border-bottom: 0; padding: 10px 0; }
#xfs-sheet .xfs-desc { padding: 0 0 14px; } #xfs-sheet .xfs-ta { position: relative; } #xfs-sheet .xfs-ta textarea { display: block; min-height: 92px; max-height: 44vh; resize: none; border-radius: 18px; background: var(--xfs-soft); border-color: transparent; padding: 12px 44px 12px 15px; font-size: 16px; line-height: 1.75; } #xfs-sheet .xfs-ta textarea:focus { border-color: var(--xfs-t40); outline: 0; } #xfs-sheet .xfs-zoom { position: absolute; top: 6px; right: 6px; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: var(--xfs-bg); border: 1px solid var(--xfs-line); cursor: pointer; } #xfs-sheet .xfs-zoom .xfw-ico { width: 17px; height: 17px; }
#xfs-sheet .xfs-descbar { display: flex; align-items: center; gap: 8px; padding: 9px 2px 0; } #xfs-sheet .xfs-descbar > small { opacity: .5; font-size: 12px; } #xfs-sheet .xfs-descbar > i { flex: 1; } #xfs-sheet .xfs-hd + .xfs-scroll > .xfw-peekhead { min-height: 40px; }
#xfs-sheet .xfs-main { background: var(--xfs-accent); color: var(--xfs-on); border-radius: 22px; padding: 12px; text-align: center; font-size: 14.5px; cursor: pointer; flex: none; } #xfs-sheet .xfs-main.off { opacity: .4; }
#xfs-sheet .xfs-hd { display: flex; align-items: center; gap: 6px; font-size: 15.5px; font-weight: 600; min-height: 30px; } #xfs-sheet .xfs-hd > span:first-child { padding: 4px 10px 4px 0; cursor: pointer; display: flex; } #xfs-sheet .xfs-hd svg { width: 20px; height: 20px; }
#xfs-sheet .xfs-hd > span:first-child { margin-left: -5px; } #xfs-sheet input[type="search"] { height: 40px; padding: 0 16px; border-radius: 999px; background: var(--xfs-input); border: 1px solid var(--xfs-line); color: var(--xfs-text); font-family: var(--xfs-ui); }
#xfs-sheet .xfw-rvedit { border: 0 !important; padding: 0 !important; } #xfs-sheet .xfw-rvedit > div:first-child { display: none; } #xfs-sheet .xfw-peeklist { max-height: none; }
#xfs-sheet textarea { width: 100%; box-sizing: border-box; min-height: 116px; background: var(--xfs-input); color: var(--xfs-text); border: 1px solid var(--xfs-line); border-radius: 14px; padding: 11px 13px; font: 400 16px/1.7 var(--xfs-ui); resize: vertical; margin: 0; }
`;
const Shell = (() => {
  const KEY = 'xfw_shell';
  const BOOT = 'xfw_shell_boot'; // 开机时没撑过去的次数：连着两次就先不开，免得进不去酒馆
  const LAST = 'xfw_shell_colors';
  const FONT = 'xfw_shell_font'; // 工作台里真正显示出来的字体（有的皮肤是在自己的样式里换的字体），开过一次工作台就记住
  // 酒馆和 TT 自带的菜单项（固定的编号），别的都算自己装的
  const NATIVE_MENU = ['data_bank', 'attach_file', 'sd', 'caption', 'gallery', 'tts', 'screen_share', 'emulatorjs', 'notebook', 'chess', 'token_counter', 'dice', 'objective', 'translate'].map((k) => `#${k}_wand_container`).concat('[id^="tauritavern_shortcut_"]').join(', ');
  const DEF = { on: false, top: 'mini', more: 'col', hide: true, head: 'none', acts: 'bottom', plus: true, moreText: false, actText: false, helper: 'slide', fab: 'scroll', tap3: true, box: {}, size: 16, lh: 1.9, font: 'skin', indent: false };
  const root = doc.documentElement;
  const cfg = () => ({ ...DEF, ...(lsGet(KEY, {}) || {}) });
  const $id = (x) => doc.getElementById(x);
  let loaded = false; // 皮肤读好了没有
  let live = null; // 开着的时候：{ off: [收尾要做的事], bar, … }

  // ---------- 颜色和字 ----------
  const lsRaw = (k) => {
    try {
      return P.localStorage.getItem(k);
    } catch (e) {
      return null;
    }
  };
  const rgb = (c) => {
    const s = String(c || '').trim();
    const h = /^#([0-9a-f]{3,8})$/i.exec(s)?.[1];
    if (h) return (h.length < 6 ? [...h].slice(0, 3).map((x) => x + x) : [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6)]).map((x) => parseInt(x, 16));
    const m = s.match(/[\d.]+/g);
    return m && m.length >= 3 ? m.slice(0, 3).map(Number) : [127, 127, 127];
  };
  const mix = (a, b, t) => `rgb(${rgb(a).map((v, i) => Math.round(v * (1 - t) + rgb(b)[i] * t)).join(', ')})`;
  const veil = (c, a) => `rgba(${rgb(c).join(', ')}, ${a})`;
  const lum = (c) => rgb(c).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const SERIF = '"Songti SC", "Noto Serif CJK SC", "Noto Serif SC", "STSong", "SimSun", serif';
  function paintColors() {
    const c = cfg();
    const mode = loaded ? loadTheme() : lsRaw(THEME_KEY) || loadTheme();
    const skin = skinOf(mode);
    const p = skin ? Skins.palette(skin) : THEMES[mode] || THEMES.day;
    const bg = p['--SmartThemeBlurTintColor'];
    const text = p['--SmartThemeBodyColor'];
    const accent = p['--SmartThemeQuoteColor'];
    let quote = accent; // 引号里的话用皮肤的主色，太浅看不清就往正文颜色靠一靠
    for (let t = 0.15; t <= 0.9 && contrast(quote, bg) < 4.5; t += 0.15) quote = mix(accent, text, t);
    const ui = lsGet(FONT, {})?.[mode] || (skin && skin.font) || SANS;
    const V = {
      bg: mix(bg, bg, 0), text, line: p['--SmartThemeBorderColor'], accent, on: p['--wbm-on-accent'], btn: p['--wbm-btn'], input: p['--wbm-input'], soft: p['--xfw-soft'],
      dim: mix(text, bg, 0.38), quote, t05: veil(text, 0.05), t08: veil(text, 0.08), t12: veil(text, 0.14), t40: veil(text, 0.4),
      scheme: lum(bg) > 0.3 ? 'light' : 'dark', ui, font: c.font === 'serif' ? SERIF : c.font === 'sans' ? SANS : ui, size: `${c.size}px`, lh: String(c.lh), spring: Feel.spring, smooth: Feel.smooth,
      bunny: `url("${new URL('assets/bunny-head-line.png', EXT_URL).href}")`,
    };
    // 刚打开酒馆时皮肤还在读：先用上次的颜色顶着，免得闪一下
    if (!loaded && !skin && String(mode).startsWith('skin:')) Object.assign(V, lsGet(LAST, {}));
    else lsSet(LAST, V);
    for (const [k, v] of Object.entries(V)) root.style.setProperty('--xfs-' + k, v);
    backdrop();
  }
  // TT 在 iPhone 上把状态栏那一条涂成酒馆背景的颜色：换了底色要跟它说一声
  async function backdrop() {
    if (!P.__TAURITAVERN__) return;
    try {
      (await stModule('scripts/window-backdrop.js'))?.applyWindowBackdrop?.();
    } catch (e) { /* 只差那一条的颜色 */ }
  }
  const icoUrl = (name) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${ICO[name]}"/></svg>`)}")`;
  const css = () => {
    const names = { mes_translate: '翻译', sd_message_gen: '画图', mes_narrate: '朗读', mes_prompt: '提示词', mes_hide: '藏起来', mes_unhide: '不藏了', mes_media_gallery: '图片排法', mes_media_list: '图片排法', mes_embed: '附件', mes_swipe_picker: '历次版本', mes_create_bookmark: '存档点', mes_create_branch: '开分支', mes_copy: '复制' };
    const labels = Object.entries(names).map(([k, t]) => `html[data-xfs-acttext] #chat .extraMesButtons.visible > .${k}::after { content: '${t}'; }`).join('\n');
    const mask = (sel, name, size) => `html[data-xfs] ${sel}::before { content: ''; display: block; width: ${size}px; height: ${size}px; background: currentColor; -webkit-mask: ${icoUrl(name)} center / contain no-repeat; mask: ${icoUrl(name)} center / contain no-repeat; }`;
    const icons = [['#chat .mes_buttons .mes_copy', 'copy', 18], ['#chat .mes_buttons .mes_edit', 'pen', 19], ['#chat .extraMesButtonsHint', 'dots', 21], ['#chat .xfs-re', 'redo', 18], ['#send_but', 'send', 22]].map((x) => mask(...x)).join('\n');
    return SHELL_CSS.replace('%LABELS%', labels).replace('%ICONS%', icons);
  };

  // ---------- 小元件 ----------
  const hold = (node) => { // 酒馆一碰抽屉外面就把抽屉收起来：我们自己的栏不算「外面」
    for (const t of ['touchstart', 'mousedown', 'pointerdown']) node.addEventListener(t, (ev) => ev.stopPropagation(), { passive: true });
    return node;
  };
  // 点空白处就收起来：iPhone 上空白的地方有时等不到 click，所以抬手也算一次
  const tapOut = (node, fn) => {
    let from = null;
    node.addEventListener('pointerdown', (ev) => { from = ev.target === node ? [ev.clientX, ev.clientY] : null; });
    node.addEventListener('pointerup', (ev) => {
      if (from && ev.target === node && Math.hypot(ev.clientX - from[0], ev.clientY - from[1]) < 12) setTimeout(() => { if (node.isConnected) fn(); }, 80);
      from = null;
    });
    node.addEventListener('click', (ev) => { if (ev.target === node) fn(); });
    return node;
  };
  const role = (node, label) => {
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', label);
    return node;
  };
  const ib = (face, label, fn) => role(el('div', { className: 'xfs-ib', title: label, onclick: fn }, [typeof face === 'string' ? ico(face) : face]), label);
  const bunny = () => el('span', { className: 'xfs-bun' });
  const NAV = {
    'ai-config-button': ['slide', '预设'], 'sys-settings-button': ['plug', 'API'], 'advanced-formatting-button': ['letter', '格式'], 'WI-SP-button': ['book', '世界书'],
    'user-settings-button': ['gear', '酒馆设置'], 'backgrounds-button': ['photo', '背景'], 'extensions-settings-button': ['blocks', '扩展'], 'persona-management-button': ['user', '人设'], rightNavHolder: ['card', '角色卡'],
  };
  const drawers = () => [...doc.querySelectorAll('#top-settings-holder > .drawer')].map((d) => {
    const toggle = d.querySelector(':scope > .drawer-toggle');
    if (!toggle || P.getComputedStyle(d).display === 'none') return null;
    const icon = toggle.querySelector('.drawer-icon') || toggle;
    const [face, name] = NAV[d.id] || [];
    const fa = [...icon.classList].filter((c) => /^fa[-srlb]?/.test(c)).join(' ');
    return {
      name: name || String(icon.title || toggle.title || '').trim() || '其他', panel: d.querySelector(':scope > .drawer-content'),
      face: () => (face ? ico(face) : fa ? el('i', { className: fa }) : ico('box')),
      warn: icon.classList.contains('redOverlayGlow') || !!icon.querySelector('.redOverlayGlow'), open: () => icon.click(),
    };
  }).filter(Boolean);
  const opened = () => drawers().find((d) => d.panel?.classList.contains('openDrawer'));
  // 打开工作台，再去指定的地方
  async function bench(go) {
    closeSheet();
    closeMore();
    await openPanel();
    await go?.();
  }

  // ---------- 顶栏 ----------
  function buildBar() {
    const face = el('img', { alt: '', style: { display: 'none' } });
    face.addEventListener('error', () => { face.style.display = 'none'; });
    const name = el('b');
    const sub = el('small');
    const who = role(el('div', { className: 'xfs-who', onclick: () => {
      if (opened()) return;
      const av = Cards.currentCardAvatar?.();
      if (av && !ctx().groupId) bench(() => jumpCard(av, () => showTab('now')));
      else bench(() => showTab('cards'));
    } }, [face, el('div', { className: 'xfs-nm' }, [name, sub])]), '看这张卡的档案');
    const back = ib('back', '返回', () => {
      const d = opened();
      if (d) d.open();
      else bench(() => showTab('cards'));
    });
    const dot = el('span', { className: 'xfs-dot', style: { display: 'none' } });
    const more = ib('dots', '酒馆的各个面板', () => (live.more ? closeMore() : openMore()));
    more.append(dot);
    live.bar = hold(el('div', { id: 'xfs-bar' }, [back, who, ib(bunny(), '小兔', () => openSheet()), more]));
    live.paintBar = () => {
      const d = opened();
      const list = drawers();
      dot.style.display = list.some((x) => x.warn) ? '' : 'none';
      root.toggleAttribute('data-xfs-drawer', !!d);
      const c = ctx();
      root.toggleAttribute('data-xfs-group', !!c.groupId);
      const info = d ? { name: d.name, sub: '', face: '' } : nowInfo();
      name.textContent = info.name;
      sub.textContent = info.sub;
      sub.style.display = info.sub ? '' : 'none';
      face.style.display = info.face ? '' : 'none';
      if (info.face && face.getAttribute('src') !== info.face) face.src = info.face;
      if (d) show();
    };
    root.append(live.bar);
  }
  // 现在开着哪张卡、哪个存档、什么预设
  function nowInfo() {
    const c = ctx();
    let preset = '';
    try {
      preset = nowModelPreset().preset;
    } catch (e) { /* 不显示就好 */ }
    if (c.groupId) return { name: (c.groups || []).find((g) => String(g.id) === String(c.groupId))?.name || '群聊', sub: preset, face: '' };
    const av = Cards.currentCardAvatar?.();
    const ch = av && (c.characters || []).find((x) => x && x.avatar === av);
    if (!ch) return { name: '酒馆', sub: '还没打开聊天', face: '' };
    let title = '';
    try {
      title = String(Cards.saveTitle({ av, id: String(c.getCurrentChatId?.() || '') })).replace(/ · 未命名$/, '');
    } catch (e) { /* 同上 */ }
    return { name: ch.name || '', sub: [title, preset].filter(Boolean).join(' · '), title, preset, av, face: Personas.thumbUrl('avatar', av) };
  }

  // ---------- 「···」 ----------
  function closeMore() {
    const [veil2, box] = live?.more || [];
    if (live) live.more = null;
    veil2?.remove();
    if (!box) return;
    box.id = 'xfs-more-out';
    const a = Feel.play(box, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.86 }], 150, 'ease-in', { fill: 'forwards' });
    if (a) a.finished.then(() => box.remove(), () => box.remove());
    else box.remove();
  }
  function openMore() {
    closeMore();
    live.closePlus?.();
    const row = cfg().more === 'row';
    const bare = cfg().moreText ? '' : ' bare';
    const item = (x, fn, sep) => role(el('div', { className: 'xfs-mi' + (x.warn ? ' warn' : '') + (sep ? ' sep' : ''), title: x.name, onclick: () => { closeMore(); fn(); } }, [x.face(), el('span', { textContent: x.name })]), x.name);
    const box = hold(el('div', { id: 'xfs-more', className: (row ? 'row' : 'col') + bare }, [
      ...drawers().map((d) => item(d, () => { if (!d.panel?.classList.contains('openDrawer')) d.open(); })),
      item({ name: row ? '布局' : '聊天布局', face: () => ico('layout') }, () => bench(openPage), true),
    ]));
    const veil2 = tapOut(hold(el('div', { id: 'xfs-veil' })), closeMore);
    live.more = [veil2, box];
    root.append(veil2, box);
    Feel.play(box, row ? [{ opacity: 0, translate: '0 -14px' }, { opacity: 1, offset: 0.35 }, { translate: '0 0' }] : [{ opacity: 0, scale: 0.4 }, { opacity: 1, offset: 0.3 }, { scale: 1 }], 420);
  }

  // ---------- 往下读就收起来，往上翻一点又出来 ----------
  const show = () => {
    root.removeAttribute('data-xfs-hide');
    root.removeAttribute('data-xfs-read');
  };
  function watchScroll(chat) {
    let last = chat.scrollTop;
    let run = 0; // 同一个方向上走了多远
    let hand = 0; // 手指（或滚轮）最后一次动是什么时候：生成时酒馆自己往下滚的不算
    const touch = () => { hand = Date.now(); };
    const onScroll = () => {
      const y = chat.scrollTop;
      const d = y - last;
      last = y;
      const c = cfg();
      if (Date.now() < still) return void (run = 0);
      if (!d || (!c.hide && c.fab !== 'scroll')) return;
      if (Date.now() - hand > 900) return void (run = 0);
      hand = Date.now(); // 松手以后还在滑：接着算
      run = Math.sign(run) === Math.sign(d) ? run + d : d;
      const left = chat.scrollHeight - chat.clientHeight - y;
      if (left < 24 || y < 8) return show();
      if (run < -26) show();
      else if (run > 12 && left > 160 && doc.activeElement !== $id('send_textarea') && !chat.contains(doc.activeElement?.closest?.('textarea') || null) && !live?.more) {
        root.setAttribute('data-xfs-read', '');
        if (c.hide) root.setAttribute('data-xfs-hide', '');
      }
    };
    on(chat, 'scroll', onScroll);
    for (const t of ['touchstart', 'touchmove', 'wheel']) on(chat, t, touch);
    on(doc, 'focusin', (ev) => { if (ev.target?.id === 'send_textarea') show(); });
  }
  function on(target, type, fn) {
    target.addEventListener(type, fn, { passive: true });
    live.off.push(() => target.removeEventListener(type, fn, { passive: true }));
  }

  // ---------- 输入栏：量高度、＋ ----------
  function watchForm(chat, form) {
    let was = 0;
    const fit = () => {
      const h = Math.round(form.getBoundingClientRect().height);
      if (!h || h === was) return;
      const stick = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 60;
      was = h;
      root.style.setProperty('--xfs-form', h + 'px');
      if (stick) chat.scrollTop = chat.scrollHeight;
    };
    const ro = new P.ResizeObserver(fit);
    ro.observe(form);
    live.off.push(() => ro.disconnect());
    fit();
  }
  function buildPlus() {
    const left = $id('leftSendForm');
    const pair = () => [[$id('options_button'), $id('options')], [$id('extensionsMenuButton'), $id('extensionsMenu')]].filter(([a, b]) => a && b);
    const shown = (p) => p.style.display !== 'none' && P.getComputedStyle(p).display !== 'none';
    const press = (b) => b.dispatchEvent(new P.MouseEvent('click', { bubbles: false })); // 不往上冒：一冒，酒馆就把另一个菜单当成「点到外面」收掉
    const plus = role(el('div', { id: 'xfs-plus', title: '聊天和扩展的菜单' }, [ico('plus')]), '聊天和扩展的菜单');
    let busy = false;
    const veil3 = tapOut(hold(el('div', { id: 'xfs-veil-plus' })), () => all(false));
    const all = (open) => {
      busy = true;
      if (open) doc.body.append(veil3); // 跟两个菜单放在同一层，才压不住它们
      else veil3.remove();
      for (const [b, p] of pair()) if (shown(p) !== open) press(b);
      plus.classList.toggle('on', open);
      root.toggleAttribute('data-xfs-menu', open);
      busy = false;
    };
    live.closePlus = () => { if (plus.classList.contains('on')) all(false); };
    plus.addEventListener('click', (ev) => {
      ev.stopPropagation();
      all(!pair().some(([, p]) => shown(p)));
    });
    // 两个菜单同进退：收掉一个，另一个也收
    const mo = new P.MutationObserver(() => {
      if (busy || !cfg().plus) return;
      const list = pair();
      const n = list.filter(([, p]) => shown(p)).length;
      if (n && n < list.length && plus.classList.contains('on')) all(false);
      else if (!n) {
        plus.classList.remove('on');
        root.removeAttribute('data-xfs-menu');
        veil3.remove();
      }
    });
    for (const [, p] of pair()) mo.observe(p, { attributes: true, attributeFilter: ['style'] });
    left.prepend(plus);
    live.off.push(() => { mo.disconnect(); plus.remove(); veil3.remove(); });
  }

  // ---------- 悬浮小兔：点开面板；能拖，松手吸到左边或右边，位置记住 ----------
  function fabDrag(fab) {
    const SPOT = 'xfw_shell_fab'; // { side: 'l' | 'r', b: 离底部多远 }
    const set = (s) => {
      root.setAttribute('data-xfs-fabside', s?.side === 'l' ? 'l' : 'r');
      if (s?.b != null) root.style.setProperty('--xfs-fb', Math.round(s.b) + 'px');
    };
    set(lsGet(SPOT, null));
    let g = null;
    let moved = 0;
    fab.addEventListener('pointerdown', (ev) => {
      if (ev.button) return;
      g = { x: ev.clientX, y: ev.clientY, on: false, id: ev.pointerId, r: fab.getBoundingClientRect() };
    });
    fab.addEventListener('pointermove', (ev) => {
      if (!g || ev.pointerId !== g.id) return;
      const dx = ev.clientX - g.x;
      const dy = ev.clientY - g.y;
      if (!g.on) {
        if (Math.hypot(dx, dy) < 9) return;
        g.on = true;
        try {
          fab.setPointerCapture(g.id);
        } catch (e) { /* 抓不住也能拖 */ }
        fab.classList.add('drag');
        Feel.tick();
      }
      fab.style.translate = `${dx}px ${dy}px`;
    });
    const end = (ev) => {
      const h = g;
      g = null;
      if (!h?.on) return;
      moved = Date.now();
      const now = fab.getBoundingClientRect();
      const H = P.innerHeight;
      const size = h.r.height;
      const b = Math.min(H - size - 70, Math.max(14, H - (now.top + size)));
      const side = now.left + now.width / 2 < P.innerWidth / 2 ? 'l' : 'r';
      set({ side, b });
      lsSet(SPOT, { side, b });
      fab.style.translate = '';
      fab.classList.add('snap'); // 这一下不要自带的过渡，由弹簧来
      const to = fab.getBoundingClientRect();
      Feel.play(fab, [{ translate: `${now.left - to.left}px ${now.top - to.top}px` }, { translate: '0 0' }], 520);
      fab.classList.remove('drag');
      setTimeout(() => fab.classList.remove('snap'), 540);
      if (ev.type === 'pointerup') Feel.tick();
    };
    fab.addEventListener('pointerup', end);
    fab.addEventListener('pointercancel', end);
    fab.addEventListener('click', () => { if (Date.now() - moved > 350) openSheet(); });
  }

  // ---------- 扩展菜单：酒馆自带的那些折成一条，放最上面；请求查看器（提示词查看器）留在外面 ----------
  // 扩展菜单里的每一项：{ node, key, name, native }
  function menuItems() {
    const menu = $id('extensionsMenu');
    const out = [];
    const seen = new Set();
    const add = (node, holder) => {
      const name = node.textContent.replace(/\s+/g, ' ').trim();
      if (!name || node.id === 'xfs-native') return;
      const many = holder && holder.childElementCount > 1;
      let key = node.id || (holder?.id ? holder.id + (many ? '/' + name : '') : 't:' + name);
      if (seen.has(key)) key += '/' + name;
      seen.add(key);
      const native = (node.matches(NATIVE_MENU) || !!holder?.matches(NATIVE_MENU)) && node.id !== 'tauritavern_shortcut_llm-api-logs';
      out.push({ node, key, name, native });
    };
    for (const x of menu?.children || []) {
      if (x.matches('.extension_container') || (!x.matches('.list-group-item') && P.getComputedStyle(x).display === 'contents')) for (const y of x.children) add(y, x);
      else add(x, null);
    }
    return out;
  }
  const inBox = (x) => cfg().box?.[x.key] ?? x.native; // 没动过的：酒馆自带的收进去，自己装的留在外面
  function buildNative() {
    const menu = $id('extensionsMenu');
    if (!menu) return;
    const n = el('small');
    const head = role(el('div', { id: 'xfs-native', className: 'list-group-item' }, [ico('box'), el('span', { textContent: '收纳箱' }), n, ico('down')]), '收纳箱：收起来的扩展');
    menu.prepend(head);
    const sort = () => {
      let k = 0;
      for (const x of menuItems()) {
        const yes = inBox(x);
        if (yes) k++;
        if (x.node.hasAttribute('data-xfs-box') !== yes) x.node.toggleAttribute('data-xfs-box', yes);
      }
      n.textContent = k ? String(k) : '';
      head.style.display = k ? '' : 'none';
    };
    sort();
    live.sortMenu = sort;
    let t = 0;
    const mo = new P.MutationObserver(() => { // 有的扩展晚一点才把按钮放进来
      clearTimeout(t);
      t = setTimeout(sort, 60);
    });
    mo.observe(menu, { childList: true, subtree: true });
    // 酒馆在菜单上先一步收到点击就会把菜单收掉，所以在最外面拦下来
    const flip = (ev) => {
      if (!ev.target?.closest?.('#xfs-native')) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      root.toggleAttribute('data-xfs-native');
    };
    P.addEventListener('click', flip, true);
    live.off.push(() => {
      clearTimeout(t);
      mo.disconnect();
      P.removeEventListener('click', flip, true);
      head.remove();
      for (const x of doc.querySelectorAll('[data-xfs-box]')) x.removeAttribute('data-xfs-box');
    });
  }

  // ---------- 正文连点三下：进入修改，光标落在点的那个地方 ----------
  function watchTaps(chat) {
    let n = 0;
    let last = { t: 0, x: 0, y: 0, m: null };
    let down = null;
    const skip = 'a, button, input, textarea, select, summary, label, img, video, audio, iframe, [onclick], [role="button"], .mes_buttons, .mes_edit_buttons, .swipe_left, .swipeRightBlock, .mes_reasoning_details, .menu_button';
    const clear = () => { try { P.getSelection()?.removeAllRanges(); } catch (e) { /* 没选中就算了 */ } };
    const count = (x, y, target) => {
      const text = target?.closest?.('.mes_text');
      const m = text?.closest('.mes');
      const now = Date.now();
      if (!cfg().tap3 || !m || target.closest(skip) || text.querySelector('textarea')) return void (n = 0);
      n = m === last.m && now - last.t < 420 && Math.hypot(x - last.x, y - last.y) < 44 ? n + 1 : 1;
      last = { t: now, x, y, m };
      if (n === 2) { // 第二下以后 iPhone 会想选中文字：先不让它选
        m.classList.add('xfs-noselect');
        setTimeout(() => m.classList.remove('xfs-noselect'), 700);
      }
      if (n < 3) return;
      n = 0;
      const b = m.querySelector('.mes_buttons .mes_edit');
      if (!b) return;
      const spot = wordsAt(text, x, y);
      clear();
      live.edit?.(m, b, spot);
      return true;
    };
    on(chat, 'touchstart', (ev) => {
      const p = ev.touches[0];
      down = ev.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: Date.now() } : null;
    });
    const up = (ev) => {
      const p = ev.changedTouches[0];
      if (!down || ev.touches.length || Date.now() - down.t > 350 || Math.hypot(p.clientX - down.x, p.clientY - down.y) > 12) n = 0;
      else if (count(p.clientX, p.clientY, ev.target) && ev.cancelable) ev.preventDefault(); // 第三下已经用掉了：别再让系统按手指的位置重放一次光标
      down = null;
    };
    chat.addEventListener('touchend', up, { passive: false });
    live.off.push(() => chat.removeEventListener('touchend', up, { passive: false }));
    on(chat, 'mouseup', (ev) => { if (ev.detail && !ON_IOS && Date.now() - last.t > 60) count(ev.clientX, ev.clientY, ev.target); });
  }
  // 点的地方前后几个字，和它大约在全文的哪个位置
  function wordsAt(text, x, y) {
    try {
      const r = doc.caretRangeFromPoint?.(x, y);
      if (!r || r.startContainer.nodeType !== 3 || !text.contains(r.startContainer)) return null;
      const s = r.startContainer.data;
      const from = Math.max(0, r.startOffset - 8);
      const pre = doc.createRange();
      pre.setStart(text, 0);
      pre.setEnd(r.startContainer, r.startOffset);
      return { s: s.slice(from, from + 18), off: r.startOffset - from, at: pre.toString().length / Math.max(1, text.textContent.length) };
    } catch (e) {
      return null;
    }
  }
  // 在全文里找回那几个字：整段找不到（中间夹着星号、名字宏）就用短一点的，再不行按比例估
  function find(all, { s, off, at }) {
    for (const wide of [7, 4, 2]) {
      const from = Math.max(0, off - wide);
      const bit = s.slice(from, off + wide);
      if (bit.trim().length < 3) continue;
      let best = -1;
      for (let i = all.indexOf(bit); i >= 0; i = all.indexOf(bit, i + 1)) if (best < 0 || Math.abs(i / all.length - at) < Math.abs(best / all.length - at)) best = i;
      if (best >= 0) return Math.min(all.length, best + off - from);
    }
    return Math.round(all.length * at);
  }

  // ---------- 改正文：固定一个框，停在要改的地方；改完回到刚才看的地方 ----------
  let still = 0; // 这个时间以前的滚动是我们自己滚的，栏别跟着收
  // 照着输入框排一份一样的字，量得出第几个字在第几行
  function ruler(ta) {
    const cs = P.getComputedStyle(ta);
    const box = el('div', { ariaHidden: 'true' });
    for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'tabSize', 'wordBreak', 'lineBreak', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']) box.style[k] = cs[k];
    Object.assign(box.style, { position: 'fixed', left: '0', top: '0', width: ta.clientWidth + 'px', boxSizing: 'border-box', border: '0', margin: '0', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', visibility: 'hidden', pointerEvents: 'none', zIndex: '-1' });
    const words = doc.createTextNode(ta.value + '\u200b');
    box.append(words);
    root.append(box);
    const base = box.getBoundingClientRect().top;
    const r = doc.createRange();
    const y = (i) => {
      const k = Math.max(0, Math.min(i, words.length - 1));
      r.setStart(words, k);
      r.setEnd(words, k + 1);
      const q = r.getClientRects();
      return q.length ? q[0].top - base : k ? y(k - 1) : 0;
    };
    const at = (top) => {
      let [a, b] = [0, words.length - 1];
      while (a < b) {
        const mid = (a + b) >> 1;
        if (y(mid) < top) a = mid + 1;
        else b = mid;
      }
      return a;
    };
    return { y, at, off: () => box.remove() };
  }
  const measure = (ta, fn) => {
    const k = ruler(ta);
    try {
      return fn(k);
    } finally {
      k.off();
    }
  };
  function watchEdit(chat) {
    let now = null;
    let want = null;
    let touched = 0;
    const box = () => {
      const { ta, m } = now;
      const c = chat.getBoundingClientRect();
      const f = $id('form_sheld')?.getBoundingClientRect();
      const typing = root.hasAttribute('data-xfs-edit') && root.getAttribute('data-xfs') === 'mini';
      const acts = m.querySelector('.mes_edit_buttons');
      const below = root.getAttribute('data-xfs-acts') === 'bottom';
      return { ta, acts, below, top: c.top + (typing ? 10 : parseFloat(P.getComputedStyle(chat).paddingTop) - 6 || 10), bottom: f?.height ? Math.min(c.bottom, f.top + 8) : c.bottom, ah: (acts?.offsetHeight || 0) + 16 };
    };
    const fit = (first) => {
      if (!now?.ta.isConnected) return;
      const { ta, acts, below, top, bottom, ah } = box();
      const tall = ta.clientHeight;
      const caret = measure(ta, (k) => k.y(ta.selectionStart));
      const seen = first === true || (caret - ta.scrollTop > -8 && caret - ta.scrollTop < tall);
      root.style.setProperty('--xfs-edit', Math.max(150, Math.round(bottom - top - ah)) + 'px');
      const r = ta.getBoundingClientRect();
      const a = below ? r.top : Math.min(r.top, acts?.getBoundingClientRect().top ?? r.top);
      const b = below ? r.bottom + ah : r.bottom + 8;
      const full = ta.scrollHeight > ta.clientHeight + 2;
      const d = full || a < top ? a - top : b > bottom ? Math.min(a - top, b - bottom) : 0;
      still = Date.now() + 500;
      if (Math.abs(d) > 1) chat.scrollTop += d;
      if (!full || !seen) return;
      const at = caret - ta.scrollTop;
      if (first === true || at < 12 || at > ta.clientHeight - 44) ta.scrollTop = caret - ta.clientHeight * 0.38;
    };
    const place = () => {
      if (now?.at >= 0 && now.ta.selectionStart !== now.at) now.ta.setSelectionRange(now.at, now.at);
    };
    const begin = (ta) => {
      if (!live || now?.ta === ta || !ta.isConnected) return;
      now?.off();
      const m = ta.closest('.mes');
      const mine = want && want.m === m && Date.now() - want.t < 3000 ? want : null;
      want = null;
      touched = 0;
      const ro = new P.ResizeObserver(() => fit());
      const mo = new P.MutationObserver(() => { if (!ta.isConnected) end(); });
      now = { ta, m, at: -1, off: () => { ro.disconnect(); mo.disconnect(); } };
      root.toggleAttribute('data-xfs-edit', doc.activeElement === ta);
      const long = ta.scrollHeight > box().bottom - box().top - box().ah;
      if (mine?.spot && (long || mine.sure)) now.at = find(ta.value, mine.spot);
      place();
      fit(true);
      ro.observe(chat);
      mo.observe(m, { childList: true, subtree: true });
      // 键盘升起来的时候系统会自己挪一下，等它停了再摆正；手已经碰过就不动了
      for (const t of [90, 260, 520]) {
        setTimeout(() => {
          if (now?.ta !== ta || touched) return;
          place();
          fit(true);
        }, t);
      }
    };
    const end = () => {
      const { m, back, off } = now;
      off();
      now = null;
      root.removeAttribute('data-xfs-edit');
      root.style.removeProperty('--xfs-edit');
      if (!back) return;
      touched = 0;
      const go = () => { if (!now && !touched && m.isConnected) goBack(chat, m, back); };
      P.requestAnimationFrame(go);
      for (const t of [160, 420]) setTimeout(go, t);
    };
    live.edit = (m, pen, spot) => {
      want = { m, spot, sure: true, t: Date.now() };
      pen.click();
      const look = () => {
        const ta = m.querySelector('.edit_textarea');
        if (!ta) return;
        if (doc.activeElement !== ta) ta.focus({ preventScroll: true });
        begin(ta);
      };
      look();
      setTimeout(look, 60);
    };
    on(doc, 'focusin', (ev) => {
      const ta = ev.target;
      if (!ta?.matches?.('#chat .edit_textarea')) return;
      root.setAttribute('data-xfs-edit', '');
      Promise.resolve().then(() => (now?.ta === ta ? fit() : begin(ta)));
    });
    on(doc, 'focusout', (ev) => {
      if (now && ev.target === now.ta) {
        root.removeAttribute('data-xfs-edit');
        setTimeout(fit, 30);
      }
    });
    for (const t of ['touchstart', 'wheel', 'mousedown']) on(chat, t, () => { touched = Date.now(); });
    // 点铅笔：记下眼前正看着的那几个字；点勾、点叉：记下改到哪儿了
    const press = (ev) => {
      const b = ev.target?.closest?.('.mes_edit, .mes_edit_done, .mes_edit_cancel, .mes_edit_buttons .menu_button');
      if (!b) return;
      if (b.matches('.mes_edit')) {
        const m = b.closest('.mes');
        const text = m?.querySelector('.mes_text');
        if (!text || (want && Date.now() - want.t < 200)) return;
        const c = chat.getBoundingClientRect();
        const r = text.getBoundingClientRect();
        const [a, z] = [Math.max(r.top, c.top + 60), Math.min(r.bottom, $id('form_sheld')?.getBoundingClientRect().top || c.bottom)];
        let spot = null;
        for (const d of [0, 24, -24, 52, -52, 90, -90]) {
          const y = (a + z) / 2 + d;
          if (!spot && y > a && y < z) spot = wordsAt(text, r.left + Math.min(70, r.width / 2), y);
        }
        want = { m, spot, t: Date.now() };
        return;
      }
      if (!now || !now.m.contains(b)) return;
      if (!b.matches('.mes_edit_done, .mes_edit_cancel')) return void setTimeout(fit, 80);
      const { ta } = now;
      const top = ta.getBoundingClientRect().top;
      now.back = measure(ta, (k) => {
        let i = ta.selectionStart;
        let y = k.y(i) - ta.scrollTop;
        if (y < 0 || y > ta.clientHeight - 10) i = k.at(ta.scrollTop + ta.clientHeight * 0.38);
        y = k.y(i) - ta.scrollTop;
        return { all: ta.value, i, y: top + y };
      });
    };
    chat.addEventListener('click', press, true);
    // 按框下面那排的时候键盘先别收：一收，整排就挪走了，会按空
    const keep = (ev) => { if (now && ev.target?.closest?.('.mes_edit_buttons')) ev.preventDefault(); };
    chat.addEventListener('mousedown', keep);
    live.off.push(() => {
      chat.removeEventListener('click', press, true);
      chat.removeEventListener('mousedown', keep);
      now?.off();
      now = null;
    });
  }
  // 改完以后，把刚才那一行放回眼前
  function goBack(chat, m, { all, i, y }) {
    const text = m.querySelector('.mes_text');
    if (!text || text.querySelector('textarea')) return;
    const c = chat.getBoundingClientRect();
    const walk = doc.createTreeWalker(text, 4);
    const nodes = [];
    let full = '';
    while (walk.nextNode()) {
      nodes.push([full.length, walk.currentNode]);
      full += walk.currentNode.data;
    }
    const line = all.slice(all.lastIndexOf('\n', i - 1) + 1, (all.indexOf('\n', i) + 1 || all.length + 1) - 1);
    const col = i - all.lastIndexOf('\n', i - 1) - 1;
    const bits = line.split(/[*_~`"“”#>|<]+/).map((t) => t.trim()).filter((t) => t.length > 2);
    let seek = 0;
    const near = bits.map((t) => { seek = line.indexOf(t, seek); return { t, d: col < seek ? seek - col : col > seek + t.length ? col - seek - t.length : 0, k: Math.max(0, Math.min(col - seek, t.length - 3)) }; }).sort((a, b) => a.d - b.d);
    let hit = -1;
    for (const { t, k } of near) {
      for (const bit of [t.slice(Math.max(0, k - 6), k + 8), t.slice(k, k + 5)]) {
        for (let p = full.indexOf(bit); bit.length > 2 && p >= 0; p = full.indexOf(bit, p + 1)) if (hit < 0 || Math.abs(p / full.length - i / all.length) < Math.abs(hit / full.length - i / all.length)) hit = p;
        if (hit >= 0) break;
      }
      if (hit >= 0) break;
    }
    let top;
    const at = nodes.filter(([p]) => p <= hit).pop();
    if (hit >= 0 && at) {
      const r = doc.createRange();
      r.setStart(at[1], hit - at[0]);
      r.setEnd(at[1], Math.min(at[1].length, hit - at[0] + 1));
      top = r.getBoundingClientRect().top;
    } else {
      const r = text.getBoundingClientRect();
      top = r.top + (r.height * i) / Math.max(1, all.length);
    }
    const to = Math.max(c.top + 90, Math.min(y, c.top + c.height * 0.5));
    still = Date.now() + 500;
    if (Math.abs(top - to) > 2) chat.scrollTop += top - to;
  }

  // ---------- 最后一楼的「重写」：另写一版，原来那版还在，左右翻得到 ----------
  function buildRedo(chat) {
    const b = role(el('div', { className: 'mes_button xfs-re', title: '重写', onclick: async (ev) => {
      ev.stopPropagation();
      const c = ctx();
      const i = Number(b.closest('.mes')?.getAttribute('mesid'));
      const m = c.chat?.[i];
      if (!m) return;
      try {
        if (typeof c.swipe?.to === 'function') await c.swipe.to(null, 'right', { forceMesId: i, forceSwipeId: Math.max(1, (m.swipes || []).length) });
        else $id('option_regenerate')?.click();
      } catch (e) {
        toast('error', '没重写成：' + errText(e));
      }
    } }), '重写这一条');
    const place = () => {
      const m = chat.querySelector(':scope > .last_mes');
      const row = m && m.getAttribute('is_user') !== 'true' && m.getAttribute('is_system') !== 'true' && Number(m.getAttribute('mesid')) > 0 ? m.querySelector('.mes_buttons') : null;
      if (!row) b.remove();
      else if (b.parentElement !== row) row.append(b);
    };
    let wait = 0;
    const soon = () => { if (!wait) wait = P.requestAnimationFrame(() => { wait = 0; place(); }); };
    // 看不见的楼层停掉动画，省电也少卡
    const io = new P.IntersectionObserver((list) => {
      for (const { target: m, isIntersecting } of list) {
        if (isIntersecting) m.classList.remove('xfs-away');
        else if (m.getAnimations?.({ subtree: true }).length) m.classList.add('xfs-away'); // 只管真有动画的（状态栏、小剧场之类）
      }
    }, { root: chat, rootMargin: '60% 0px' });
    const mo = new P.MutationObserver((list) => {
      for (const r of list) for (const n of r.addedNodes) if (n.classList?.contains('mes')) io.observe(n);
      soon();
    });
    mo.observe(chat, { childList: true });
    for (const m of chat.querySelectorAll(':scope > .mes')) io.observe(m);
    place();
    live.off.push(() => { mo.disconnect(); io.disconnect(); b.remove(); chat.querySelectorAll('.xfs-away').forEach((x) => x.classList.remove('xfs-away')); });
  }

  // ---------- 点一下小兔 ----------
  function closeSheet(soft) {
    const dim = live?.sheet;
    if (live) live.sheet = null;
    if (!dim) return;
    dim.fit?.();
    const box = dim.querySelector('#xfs-sheet');
    const from = soft && box ? P.getComputedStyle(box).transform : '';
    const a = soft && Feel.play(box, [{ transform: from === 'none' ? 'translateY(0)' : from }, { transform: `translateY(${box.offsetHeight + 40}px)` }], 260, 'cubic-bezier(0.4, 0, 1, 1)', { fill: 'forwards' });
    if (!a) return dim.remove();
    dim.style.pointerEvents = 'none';
    Feel.play(dim, [{ backgroundColor: P.getComputedStyle(dim).backgroundColor }, { backgroundColor: 'rgba(0, 0, 0, 0)' }], 240, 'ease-out', { fill: 'forwards' });
    a.finished.then(() => dim.remove(), () => dim.remove());
  }
  // 往下拖走：从顶上那条拖，或者内容已经在最上面时直接往下拖；松手时拖得够远或者甩得够快就收，不然弹回去
  function dragAway(dim, box) {
    let g = null;
    const paint = (y) => {
      box.style.transform = `translateY(${y}px)`;
      dim.style.backgroundColor = `rgba(0, 0, 0, ${(0.24 * Math.max(0, 1 - Math.max(0, y) / box.offsetHeight)).toFixed(3)})`;
    };
    box.addEventListener('touchstart', (ev) => {
      const t = ev.touches[0];
      if (ev.touches.length !== 1 || box.classList.contains('xfw-zoomed') || ev.target.closest('input[type="search"], select')) return void (g = null);
      const ta = ev.target.closest('textarea');
      const sc = ev.target.closest('.xfs-scroll');
      if (ta && ta.scrollTop > 0) return void (g = null);
      g = { x: t.clientX, y0: t.clientY, y: t.clientY, sc, on: false, last: t.clientY, at: performance.now(), v: 0 };
    }, { passive: true });
    box.addEventListener('touchmove', (ev) => {
      if (!g) return;
      const t = ev.touches[0];
      const d = t.clientY - g.y0;
      if (!g.on) {
        if (d < 0 || Math.abs(t.clientX - g.x) > Math.abs(d) + 2 || (g.sc && g.sc.scrollTop > 0)) return void (g = null);
        if (ev.cancelable) ev.preventDefault();
        if (d < 7) return;
        g.on = true;
        g.y0 = t.clientY;
      }
      if (ev.cancelable) ev.preventDefault();
      const now = performance.now();
      if (now > g.at) g.v = 0.7 * ((t.clientY - g.last) / (now - g.at)) + 0.3 * g.v;
      g.last = t.clientY;
      g.at = now;
      const y = t.clientY - g.y0;
      paint(y >= 0 ? y : y / 6); // 往上拽：有点阻力
    }, { passive: false });
    const end = () => {
      const h = g;
      g = null;
      if (!h?.on) return;
      const y = h.last - h.y0;
      if (y > box.offsetHeight * 0.32 || (h.v > 0.4 && y > 20)) {
        Feel.tick();
        return closeSheet(true);
      }
      box.style.transform = '';
      dim.style.backgroundColor = '';
      Feel.play(box, [{ transform: `translateY(${y >= 0 ? y : y / 6}px)` }, { transform: 'none' }], 460);
    };
    for (const t of ['touchend', 'touchcancel']) box.addEventListener(t, end, { passive: true });
  }
  let bookAt = { name: '', y: 0 }; // 条目看到哪了
  let presetAt = { name: '', y: 0 };
  const whoAt = { q: '', open: new Set(), folds: new Set(), by: lsGet('xfw_shell_who', 'card') === 'name' ? 'name' : 'card' }; // 人设页：搜的字、展开着的
  function openSheet(at = {}) {
    live.closePlus?.();
    closeSheet();
    closeMore();
    const box = el('div', { id: 'xfs-sheet', className: 'wbm-root' });
    const dim = hold(el('div', { id: 'xfs-dim' }, [el('style', { textContent: THEME_CSS }), box]));
    tapOut(dim, () => closeSheet(true));
    dragAway(dim, box);
    // 键盘弹出来时面板待在键盘上面
    const vv = P.visualViewport;
    const fit = () => { if (vv) Object.assign(dim.style, { top: vv.offsetTop + 'px', height: vv.height + 'px', bottom: 'auto' }); };
    for (const t of ['resize', 'scroll']) vv?.addEventListener(t, fit);
    dim.fit = () => { for (const t of ['resize', 'scroll']) vv?.removeEventListener(t, fit); };
    fit();
    for (const [k, v] of Object.entries({ '--wbm-on-accent': 'on', '--wbm-btn': 'btn', '--wbm-input': 'input', '--xfw-soft': 'soft' })) dim.style.setProperty(k, `var(--xfs-${v})`);
    live.sheet = dim;
    root.append(dim);
    Feel.play(dim, [{ backgroundColor: 'rgba(0, 0, 0, 0)' }, {}], 240, 'ease-out');
    P.requestAnimationFrame(() => Feel.play(box, [{ transform: `translateY(${box.offsetHeight + 40}px)` }, { transform: 'none' }], 520));
    const alive = () => live?.sheet === dim;
    const info = nowInfo();
    let page = 0;
    // 换一页：新的一页从旁边滑进来，面板高度慢慢变过去
    const turn = (nodes, body, dir, ready) => {
      const me = ++page;
      const a = box.offsetHeight;
      box.replaceChildren(...nodes);
      if (!a) return;
      box.style.height = a + 'px';
      Promise.resolve(ready).then(() => new Promise((r) => P.requestAnimationFrame(r))).then(() => {
        if (me !== page || !box.isConnected) return;
        box.style.height = '';
        const b = box.offsetHeight;
        if (Math.abs(a - b) > 2) Feel.play(box, [{ height: a + 'px' }, { height: b + 'px' }], 380, Feel.smooth);
        for (const n of dir ? [].concat(body) : []) Feel.play(n, [{ opacity: 0, translate: `${dir * 22}px 0` }, { opacity: 1, translate: '0 0' }], 320, Feel.smooth);
      });
    };
    const go = (title, fill, right) => {
      const body = el('div', { className: 'xfs-scroll' });
      const head = el('div', { className: 'xfs-hd' }, [role(el('span', { onclick: () => home(-1) }, [ico('back')]), '返回'), el('span', { textContent: title }), right || null].filter(Boolean));
      const done = Promise.resolve().then(() => fill(body, head)).catch((e) => body.append(muted('没读出来：' + errText(e), { padding: '14px 0' })));
      turn([head, body], body, 1, done);
    };
    const line = ({ img: src, title, sub, right, on: lit, fn }) => role(el('div', { className: 'xfs-ln' + (lit ? ' on' : ''), onclick: fn }, [
      src ? el('img', { src, alt: '', loading: 'lazy' }) : null,
      el('div', { className: 'xfs-lt' }, [el('b', { textContent: title }), sub ? el('small', { textContent: sub }) : null].filter(Boolean)),
      el('span', { textContent: right || '' }),
    ].filter(Boolean)), title);
    // 做一件事：成了就收起来，没成就说一声
    const act = async (fn, ok) => {
      try {
        const rs = await fn();
        if (rs === false) return;
        if (ok) toast('success', ok);
        if (alive()) closeSheet(true);
        live?.paintBar?.();
      } catch (e) {
        toast('error', errText(e));
      }
    };
    const finder = (body, hint, list, paint) => {
      const out = el('div');
      const fill = (w) => {
        const ws = w.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const hit = list.filter((x) => ws.every((k) => x.key.toLowerCase().includes(k)));
        out.replaceChildren(...(hit.length ? hit.map(paint) : [muted('没有找到', { padding: '14px 0' })]));
      };
      if (list.length > 6) {
        const q = el('input', { className: 'text_pole', type: 'search', placeholder: hint, style: { width: '100%', boxSizing: 'border-box', margin: '0 0 4px', fontSize: '16px' } });
        q.addEventListener('input', () => fill(q.value));
        body.append(q);
      }
      fill('');
      body.append(out);
    };
    const bookPage = (name) => go(name, (body) => {
      let ready = () => {};
      const done = new Promise((r) => { ready = r; });
      const here = () => { // 从工作台回来：关掉工作台，接着看这本书
        closePanel();
        openSheet({ book: name });
      };
      body.addEventListener('scroll', () => { if (body.dataset.ok) bookAt = { name, y: body.scrollTop }; }, { passive: true });
      body.append(Books.entryPeek(name, here, {
        entry: (uid) => bench(() => jumpTo('books', (pane, b) => Books.openEntry(pane, name, uid, b), here)),
        whole: () => bench(() => jumpBook(name, here)),
        done: () => {
          if (bookAt.name === name) body.scrollTop = bookAt.y;
          body.dataset.ok = '1';
          ready();
        },
      }));
      setTimeout(ready, 400);
      return done;
    });
    function home(dir = 0) {
      if (!info.av) {
        box.replaceChildren(bunSay('现在没开着单人聊天，去工作台挑一张卡吧～', { padding: '6px 0' }), el('div', { className: 'xfs-main', textContent: '打开工作台', onclick: () => bench() }));
        return;
      }
      const me = el('small');
      const books = el('div');
      const cell = (icon, t, fn) => role(el('div', { onclick: fn }, [ico(icon), el('span', { textContent: t })]), t);
      const parts = [
        el('div', { className: 'xfs-top' }, [el('img', { src: info.face, alt: '' }), el('div', { style: { minWidth: '0', flex: '1' } }, [el('b', { textContent: info.name }), el('small', { textContent: info.title }), me])]),
        el('div', { className: 'xfs-grid' }, [
          cell('pen', '记一笔', () => go(`记一笔 · ${info.title}`, async (body) => { body.append(await Cards.quick.review(info.av, () => closeSheet(true))); })),
          cell('clock', '换存档', () => go('换存档', savesPage)),
          cell('user', '人设', () => go('人设', personaPage)),
          cell('slide', '预设', () => go('预设', presetPage)),
        ]),
        books,
        el('div', { className: 'xfs-main', textContent: '打开工作台', onclick: () => bench() }),
      ];
      Promise.resolve(Personas.currentAvatar?.()).then((a) => {
        const p = (Personas.personaList?.() || []).find((x) => x.avatar === a);
        me.textContent = [p ? `人设 ${p.name}` : '', info.preset ? `预设 ${info.preset}` : ''].filter(Boolean).join(' · ');
      }, () => {});
      const got = Cards.quick.books(info.av).then((wb) => {
        if (!alive() || !books.isConnected) return;
        const list = [wb?.primary, ...(wb?.additional || [])].filter(Boolean);
        books.replaceChildren(...list.map((n, i) => line({ title: n, right: i || !wb.primary ? '附加世界书 ›' : '世界书 ›', fn: () => bookPage(n) })));
      }, () => {});
      turn(parts, parts, dir, Promise.race([got, new Promise((r) => setTimeout(r, 160))]));
    }
    async function savesPage(body) {
      body.append(muted('小兔在找…', { padding: '14px 0' }));
      const list = await Cards.quick.saves(info.av);
      if (!alive()) return;
      body.replaceChildren(
        line({ title: '新开一段', right: '＋', fn: () => act(() => Cards.quick.fresh(info.av)) }),
        ...list.map((s) => line({ title: s.title, sub: s.sub, right: s.cur ? '正在聊' : '', on: s.cur, fn: () => (s.cur ? closeSheet(true) : act(() => Cards.enterSave(s))) })),
      );
    }
    // 人设：按「哪张卡在用」分组，这张卡的在最上面；点一下展开看设定，直接就能改
    async function personaPage(body) {
      const now = await Personas.currentAvatar?.();
      const all = Personas.personaList?.() || [];
      const byId = new Map(all.map((p) => [p.avatar, p]));
      let played = [];
      try {
        await Stats.ready();
        played = Stats.whoPlayed();
      } catch (e) { /* 没翻过聊天记录：就只按手动挂的卡分 */ }
      const cards = new Map((ctx().characters || []).filter(Boolean).map((c) => [c.avatar, c.name]));
      // 每个人设 → 它在哪些卡里用过（手动挂的也算）
      const use = new Map(all.map((p) => [p.avatar, new Map()]));
      for (const x of played) {
        const m = use.get(x.who);
        if (!m || !cards.has(x.av)) continue;
        const u = m.get(x.av) || { n: 0, at: 0, saves: [] };
        u.n += x.n;
        u.at = Math.max(u.at, x.at);
        u.saves.push(x);
        m.set(x.av, u);
      }
      for (const [av] of cards) for (const p of Cards.quick.personas(av)) {
        const m = use.get(p.avatar);
        if (m) m.set(av, { n: 0, at: 0, saves: [], ...(m.get(av) || {}), tied: true });
      }
      const groups = [];
      const placed = new Set();
      const mine = all.filter((p) => p.avatar === now || use.get(p.avatar)?.has(info.av));
      mine.sort((p, q) => (q.avatar === now) - (p.avatar === now) || (use.get(q.avatar)?.get(info.av)?.at || 0) - (use.get(p.avatar)?.get(info.av)?.at || 0));
      groups.push({ av: info.av, name: info.name, list: mine });
      mine.forEach((p) => placed.add(p.avatar));
      const rest = new Map();
      for (const p of all) {
        if (placed.has(p.avatar)) continue;
        // 在好几张卡里用过的，放到说话最多的那张底下
        const best = [...(use.get(p.avatar) || [])].sort((x, y) => (y[1].tied ? 1 : 0) - (x[1].tied ? 1 : 0) || y[1].n - x[1].n)[0];
        const key = best ? best[0] : '';
        if (!rest.has(key)) rest.set(key, { av: key, name: key ? cards.get(key) : '还没用过的', list: [], at: 0 });
        const g = rest.get(key);
        g.list.push(p);
        g.at = Math.max(g.at, best ? best[1].at : 0);
      }
      groups.push(...[...rest.values()].sort((x, y) => !x.av - !y.av || y.at - x.at));
      // 按名字：同名的一组，正在用的那个名字在最上面；只有一个的合成一组
      const names = new Map();
      for (const p of all) names.set(p.name, [...(names.get(p.name) || []), p]);
      const hot = byId.get(now)?.name;
      const lastAt = (p) => Math.max(0, ...[...(use.get(p.avatar)?.values() || [])].map((u) => u.at));
      const sorted = [...names].sort((x, y) => (y[0] === hot) - (x[0] === hot) || y[1].length - x[1].length || x[0].localeCompare(y[0], 'zh'));
      const named = sorted.filter(([k, l]) => k === hot || l.length > 1).map(([k, l]) => ({ key: 'n:' + k, name: k, same: true, list: [...l].sort((p, r) => (r.avatar === now) - (p.avatar === now) || lastAt(r) - lastAt(p)) }));
      const solo = sorted.filter(([k, l]) => k !== hot && l.length === 1).map(([, l]) => l[0]);
      if (solo.length) named.push({ key: 'n:', name: '只有一个的名字', list: solo });
      const cardsOf = (p) => {
        const l = [...(use.get(p.avatar) || [])].sort((x, y) => y[1].at - x[1].at).map(([av]) => cards.get(av));
        return l.length > 2 ? `${l.slice(0, 2).join('、')} 等 ${l.length} 张卡` : l.join('、');
      };
      const saveNames = (p, av) => {
        const u = use.get(p.avatar)?.get(av);
        const names = [...new Set((u?.saves || []).sort((x, y) => y.at - x.at).map((x) => String(Cards.saveTitle({ av, id: x.id })).replace(/ · 未命名$/, '')))];
        return names.length > 2 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 段` : names.join('、');
      };
      const q = all.length > 6 ? el('input', { className: 'text_pole', type: 'search', placeholder: '找一个人设', value: whoAt.q, style: { width: '100%', boxSizing: 'border-box', margin: '0 0 4px', fontSize: '16px' } }) : null;
      const out = el('div');
      const row = (p, g) => {
        const on = p.avatar === now;
        const wrap = el('div', { className: 'xfs-who1' });
        const main = g.same && p.title ? p.title : p.name; // 一组都同名：标题用备注才分得出来
        const sub = [main === p.title ? '' : p.title, g.key ? cardsOf(p) : saveNames(p, g.av)].filter(Boolean).join(' · ') || p.desc.replace(/\s+/g, ' ').slice(0, 40);
        const swap = on ? el('span', { className: 'xfs-now', textContent: '正在用' }) : role(el('span', { className: 'xfs-pill', textContent: '换上', onclick: (ev) => {
          ev.stopPropagation();
          Feel.tick();
          act(() => Personas.switchTo(p.avatar, false), `换上啦：${p.name}`);
        } }), `换上 ${p.name}`);
        const head = role(el('div', { className: 'xfs-ln' + (on ? ' on' : ''), onclick: () => {
          if (whoAt.open.has(p.avatar)) whoAt.open.delete(p.avatar);
          else whoAt.open.add(p.avatar);
          Feel.grow(wrap, paint);
        } }, [el('img', { src: Personas.thumbUrl('persona', p.avatar), alt: '', loading: 'lazy' }), el('div', { className: 'xfs-lt' }, [el('b', { textContent: main }), sub ? el('small', { textContent: sub }) : null].filter(Boolean)), swap]), p.name);
        const paint = () => {
          wrap.replaceChildren(head);
          if (!whoAt.open.has(p.avatar)) return;
          const ta = el('textarea', { value: p.desc, placeholder: '还没有写设定，点这里写…' });
          const n = el('small');
          const keep = role(el('span', { className: 'xfs-pill solid', textContent: '存好', onclick: () => save() }), '存好');
          const fitTa = () => {
            ta.style.height = 'auto';
            ta.style.height = Math.min(P.innerHeight * 0.44, ta.scrollHeight + 2) + 'px';
          };
          const count = () => {
            if (ta.isConnected) fitTa();
            n.textContent = `${ta.value.length} 字`;
            keep.style.display = ta.value === p.desc ? 'none' : '';
          };
          const save = async () => {
            try {
              await Personas.setDescription(p.avatar, ta.value);
              p.desc = ta.value;
              Feel.tick();
              toast('success', `存好啦：${p.name}`);
            } catch (e) {
              toast('error', '没存成：' + errText(e));
            }
            count();
          };
          ta.addEventListener('input', (ev) => {
            count();
            if (!ev.isTrusted) save(); // 从放大的那页点「确定」回来的：直接存
          });
          const big = role(el('span', { className: 'xfs-zoom', title: '放大', onclick: () => bigEditor(ta, p.name) }, [ico('zoom')]), '放大看、放大改');
          wrap.append(el('div', { className: 'xfs-desc' }, [el('div', { className: 'xfs-ta' }, [ta, big]), el('div', { className: 'xfs-descbar' }, [
            n, el('i'), keep, role(el('span', { className: 'xfs-pill', textContent: '详情 ›', onclick: () => bench(() => jumpPersona(p.avatar, () => { closePanel(); openSheet({ page: 'user' }); })) }), '打开这个人设的详情'),
          ])]));
          count();
        };
        paint();
        return wrap;
      };
      const fill = () => {
        const ws = whoAt.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const hit = (p, g) => ws.every((w) => `${p.name} ${p.title} ${g.name}`.toLowerCase().includes(w));
        const nodes = [];
        (whoAt.by === 'name' ? named : groups).forEach((g, i) => {
          const list = g.list.filter((p) => hit(p, g));
          if (!list.length) return;
          const key = g.key || g.av;
          const open = !i || ws.length > 0 || whoAt.folds.has(key);
          const flip = () => {
            if (whoAt.folds.has(key)) whoAt.folds.delete(key);
            else whoAt.folds.add(key);
            Feel.grow(out, fill);
          };
          nodes.push(role(el('div', { className: 'xfs-gh' + (open ? ' on' : '') + (i ? '' : ' first'), onclick: i ? flip : null }, [
            g.av && i ? el('img', { src: Personas.thumbUrl('avatar', g.av), alt: '', loading: 'lazy' }) : null, el('span', { textContent: i || g.key ? g.name : `${g.name} 在用的` }), el('small', { textContent: String(list.length) }), i ? ico('down') : null,
          ].filter(Boolean)), g.name));
          if (open) nodes.push(...list.map((p) => row(p, g)));
        });
        out.replaceChildren(...(nodes.length ? nodes : [muted('没有找到', { padding: '14px 0' })]));
      };
      const by = el('div', { className: 'xfs-by' });
      const paintBy = () => by.replaceChildren(capsule([['card', '按角色'], ['name', '按名字']], whoAt.by, (v) => {
        whoAt.by = v;
        lsSet('xfw_shell_who', v);
        paintBy();
        Feel.grow(out, fill);
      }, { fill: true, pad: '7px 12px' }));
      paintBy();
      q?.addEventListener('input', () => { whoAt.q = q.value; fill(); });
      fill();
      body.append(...[q, by, out].filter(Boolean));
    }
    // 预设：点名字换预设；下面的条目直接拨开关
    function presetPage(body, head) {
      if (!Presets.usable?.()) return void body.append(muted('现在用的不是聊天补全，预设换不了。', { padding: '14px 0' }));
      const back = () => { closePanel(); openSheet({ page: 'preset' }); };
      let swapping = false;
      let ready = () => {};
      const done = new Promise((r) => { ready = r; });
      const show2 = () => {
        const now = Presets.nowName();
        const title = role(el('div', { className: 'xfw-peekname', onclick: () => { swapping = !swapping; Feel.grow(body, show2); } }, [el('span', { textContent: now || '没有选预设' }), ico(swapping ? 'down' : 'swap')]), `${now}，点一下换别的预设`);
        body.replaceChildren(el('div', { className: 'xfw-peekhead' + (swapping ? ' on' : '') }, [title]));
        if (swapping) {
          const list = Presets.allNames().filter((n) => n !== now).map((n) => ({ n, key: n }));
          finder(body, '换成别的…', list, ({ n }) => line({ title: n, right: '换上', fn: async () => {
            try {
              const rs = await Presets.applySnap({ preset: n, e: new Map(), g: new Map() });
              if (rs.kept) return;
              if (rs.missing) throw new Error('这个预设找不到了');
              Feel.tick();
              toast('success', `换上啦：${n}`);
            } catch (e) {
              toast('error', errText(e));
            }
            live?.paintBar?.();
            swapping = false;
            if (alive()) Feel.grow(body, show2);
          } }));
          return;
        }
        body.append(Presets.entryPeek({
          entry: (id) => bench(() => jumpTo('presets', (pane, b) => Presets.openEntry(pane, id, b), back)),
          whole: () => bench(() => jumpTo('presets', async (p, b) => { Hub.backs.presets = b; await Presets.mount(p); }, back)),
          done: () => {
            if (presetAt.name === now) body.scrollTop = presetAt.y;
            body.dataset.ok = '1';
            ready();
          },
        }));
        setTimeout(ready, 400);
      };
      body.addEventListener('scroll', () => { if (body.dataset.ok && !swapping) presetAt = { name: Presets.nowName(), y: body.scrollTop }; }, { passive: true });
      show2();
      return done;
    }
    if (at.book) bookPage(at.book);
    else if (at.page === 'user') go('人设', personaPage);
    else if (at.page === 'preset') go('预设', presetPage);
    else home();
  }

  // ---------- 开 / 关 ----------
  function flags() {
    const c = cfg();
    root.setAttribute('data-xfs', c.top);
    root.setAttribute('data-xfs-head', c.head);
    root.setAttribute('data-xfs-acts', c.acts);
    root.toggleAttribute('data-xfs-plus', !!c.plus);
    root.toggleAttribute('data-xfs-indent', !!c.indent);
    root.toggleAttribute('data-xfs-acttext', !!c.actText);
    root.setAttribute('data-xfs-helper', c.helper);
    root.setAttribute('data-xfs-fab', c.fab);
    show();
  }
  function start() {
    if (live) return;
    const chat = $id('chat');
    const form = $id('form_sheld');
    if (!chat || !form || !$id('top-settings-holder') || !$id('leftSendForm') || !$id('rightSendForm')) throw new Error('这个版本的酒馆界面小兔不认识');
    live = { off: [], more: null, sheet: null };
    const style = el('style', { id: 'xfs-style', textContent: css() });
    doc.head.append(style);
    live.off.push(() => style.remove());
    // 美化自带的 CSS 先不生效（内容不动，关掉布局就回来）
    const rest = () => { const s = $id('custom-style'); if (s && s.media !== 'not all') s.media = 'not all'; };
    rest();
    const headMo = new P.MutationObserver(rest);
    headMo.observe(doc.head, { childList: true });
    live.off.push(() => { headMo.disconnect(); $id('custom-style')?.removeAttribute('media'); });
    const atEnd = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 80;
    flags();
    paintColors();
    buildBar();
    live.off.push(() => { closeMore(); closeSheet(); live.bar.remove(); });
    const fab = role(hold(el('div', { id: 'xfs-fab' }, [bunny()])), '小兔');
    root.append(fab);
    fabDrag(fab);
    live.off.push(() => fab.remove());
    watchForm(chat, form);
    watchScroll(chat);
    buildPlus();
    buildNative();
    buildRedo(chat);
    watchEdit(chat);
    watchTaps(chat);
    // 抽屉开合：顶栏跟着变
    const drawerMo = new P.MutationObserver(() => live?.paintBar());
    const eye = () => { for (const p of doc.querySelectorAll('#top-settings-holder > .drawer > .drawer-content, #top-settings-holder > .drawer > .drawer-toggle .drawer-icon')) drawerMo.observe(p, { attributes: true, attributeFilter: ['class'] }); };
    eye();
    const holderMo = new P.MutationObserver(eye); // 有的扩展晚一点才把自己的面板加进来
    holderMo.observe($id('top-settings-holder'), { childList: true });
    live.off.push(() => { drawerMo.disconnect(); holderMo.disconnect(); });
    // 换聊天、换预设、改名：顶栏重画
    const es = ctx().eventSource;
    const T = ctx().eventTypes || ctx().event_types || {};
    const fresh = () => { show(); setTimeout(() => live?.paintBar(), 60); };
    for (const t of [T.CHAT_CHANGED, T.OAI_PRESET_CHANGED_AFTER, T.PRESET_CHANGED, T.CHARACTER_EDITED, T.CHARACTER_RENAMED, T.CHATCOMPLETION_MODEL_CHANGED].filter(Boolean)) {
      es?.on?.(t, fresh);
      live.off.push(() => (es?.removeListener || es?.off)?.call(es, t, fresh));
    }
    live.paintBar();
    if (atEnd) P.requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
  }
  function stop() {
    if (!live) return;
    const chat = $id('chat');
    const atEnd = chat && chat.scrollHeight - chat.clientHeight - chat.scrollTop < 80;
    for (const f of live.off.reverse()) {
      try {
        f();
      } catch (e) {
        console.warn('[工作台] 收布局', e);
      }
    }
    live = null;
    for (const a of [...root.attributes]) if (/^data-xfs/.test(a.name)) root.removeAttribute(a.name);
    for (const k of [...root.style]) if (k.startsWith('--xfs-')) root.style.removeProperty(k);
    backdrop();
    if (atEnd) P.requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
  }
  // 换不过去就退回原版，别把聊天界面弄坏
  function safeStart() {
    try {
      start();
      return true;
    } catch (e) {
      console.error('[工作台] 小兔布局', e);
      try {
        stop();
      } catch (e2) { /* 尽量收干净 */ }
      live = null;
      return errText(e);
    }
  }
  function set(patch) {
    const next = { ...cfg(), ...patch };
    lsSet(KEY, next);
    if ('on' in patch) {
      if (!next.on) stop();
      else {
        const ok = safeStart();
        if (ok !== true) {
          lsSet(KEY, { ...next, on: false });
          toast('error', '布局没换成，还是原版：' + ok);
        }
      }
    } else if (live) {
      closeMore();
      flags();
      paintColors();
    }
  }
  function init() {
    if (!cfg().on) return;
    const died = Number(lsGet(BOOT, 0)) || 0;
    if (died >= 2) {
      lsSet(BOOT, 0);
      lsSet(KEY, { ...cfg(), on: false });
      return toast('warning', '小兔布局连着两次没起来，先换回原版了。想再试就去 工作台 → 设置 → 聊天布局');
    }
    lsSet(BOOT, died + 1);
    const ok = safeStart();
    if (ok !== true) toast('warning', '小兔布局没起来，先用原版：' + ok);
    setTimeout(() => lsSet(BOOT, 0), 2500);
    Promise.resolve(Skins.load()).then(() => { loaded = true; sync(); }, () => {});
  }
  // 工作台里换了皮肤、改了存档名：跟着变
  const sync = () => {
    if (!live) return;
    paintColors();
    live.paintBar();
  };
  const learn = () => {
    const card = overlay?.querySelector('.wbm-card');
    if (!card) return;
    const f = P.getComputedStyle(card).fontFamily;
    if (f && lsGet(FONT, {})?.[loadTheme()] !== f) lsSet(FONT, { [loadTheme()]: f });
  };
  // ---------- 设置 → 聊天布局 ----------
  function page(pane, back) {
    pane.innerHTML = '';
    wbHeader(pane, '聊天布局', back);
    const box = el('div', { className: 'xfw-scroll xfw-layout', style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '12px', padding: '4px 0 14px' } });
    pane.append(box);
    const c = cfg();
    const again = () => {
      const y = box.scrollTop;
      page(pane, back);
      const n = pane.querySelector('.xfw-layout');
      if (n) n.scrollTop = y;
    };
    const put = (patch) => { set(patch); again(); };
    box.append(capsule([[false, '酒馆原版'], [true, '小兔布局']], c.on, (v) => put({ on: v }), { fill: true, size: '0.95em', pad: '9px 12px' }));
    if (!c.on) {
      box.append(bunSay('换上以后，聊天界面就是小兔这套了：颜色跟着工作台现在的皮肤走，酒馆的美化先歇着。不喜欢随时换回来，原来的样子一点不动。', { padding: '4px 2px', lineHeight: '1.75' }));
      return;
    }
    const row = (label, items, key) => el('div', { className: 'xfw-layrow' }, [el('span', { textContent: label }), capsule(items, c[key], (v) => put({ [key]: v }))]);
    const step = (label, key, by, min, max, show2) => el('div', { className: 'xfw-layrow' }, [el('span', { textContent: label }), el('div', { className: 'xfw-laystep' }, [
      role(el('span', { textContent: '−', onclick: () => put({ [key]: Math.max(min, Math.round((c[key] - by) * 100) / 100) }) }), label + '小一点'),
      el('b', { textContent: show2(c[key]) }),
      role(el('span', { textContent: '＋', onclick: () => put({ [key]: Math.min(max, Math.round((c[key] + by) * 100) / 100) }) }), label + '大一点'),
    ])]);
    const part = (title, rows) => box.append(el('div', { className: 'xfw-label', textContent: title }), el('div', { className: 'xfw-laybox' }, rows.filter(Boolean)));
    part('上面和下面', [
      el('div', { className: 'xfw-layrow' }, [el('span', { textContent: '顶栏' }), capsule([['mini', '简约'], ['native', '酒馆原生']], c.top, (v) => put({ top: v, ...(v === 'native' && c.fab === 'scroll' ? { fab: 'always' } : {}) }))]), // 原生顶栏上没有小兔，悬浮的那只就一直放着
      c.top === 'mini' ? row('点「···」', [['col', '竖着一列'], ['row', '横着一排']], 'more') : null,
      c.top === 'mini' ? row('「···」里的字', [[false, '只留图标'], [true, '带字']], 'moreText') : null,
      row('往下读时', [[true, '全屏'], [false, '栏都留着']], 'hide'),
      row('悬浮小兔', [['scroll', '滑动时'], ['always', '一直在'], ['none', '不用']], 'fab'),
      row('输入框左边', [[true, '合成一个＋'], [false, '原来两个']], 'plus'),
      row('快捷键那行', [['slide', '左右滑'], ['wrap', '居中换行']], 'helper'),
      menuItems().length ? role(el('div', { className: 'xfw-layrow', style: { cursor: 'pointer' }, onclick: () => boxPage(pane, again) }, [el('span', { textContent: '扩展收纳箱' }), el('span', { className: 'xfw-linego', textContent: `收着 ${menuItems().filter(inBox).length} 个 ›` })]), '选哪些扩展放进收纳箱') : null,
    ]);
    part('楼层', [
      row('正文上面', [['none', '不放'], ['name', '名字'], ['avatar', '带头像']], 'head'),
      row('按钮', [['bottom', '正文下面'], ['native', '右上角']], 'acts'),
      row('更多按钮', [[false, '只留图标'], [true, '带字']], 'actText'),
      row('连点三下', [[true, '改这一楼'], [false, '不管']], 'tap3'),
    ]);
    part('正文', [
      row('字体', [['skin', '跟着皮肤'], ['serif', '宋体'], ['sans', '黑体']], 'font'),
      step('字号', 'size', 1, 12, 24, (v) => String(v)),
      step('行距', 'lh', 0.1, 1.4, 2.6, (v) => v.toFixed(1)),
      row('段首空两格', [[true, '空'], [false, '不空']], 'indent'),
    ]);
    part('手感', [el('div', { className: 'xfw-layrow' }, [el('span', { textContent: '拨开关时轻轻震一下' }), capsule([[true, '要'], [false, '不要']], lsGet('xfw_buzz', true) !== false, (v) => { lsSet('xfw_buzz', v); again(); })])]);
    const input = $id('chat_truncation');
    if (input) {
      const now = Number(ctx().powerUserSettings?.chat_truncation ?? input.value);
      const pick = (v) => {
        input.value = v;
        const $ = P.jQuery || P.$;
        if ($) $(input).trigger('input');
        else input.dispatchEvent(new P.Event('input', { bubbles: true }));
        again();
        toast('success', '下次打开聊天时生效');
      };
      part('省力', [el('div', { className: 'xfw-layrow' }, [el('span', { textContent: '一次读几楼' }), capsule([...new Set([20, 50, 100, now])].filter((n) => n > 0).sort((a, b) => a - b).map((n) => [n, String(n)]).concat([[0, '全部']]), now, pick)])]);
      box.append(muted('存档很长、翻起来卡的时候，少读几楼最管用；往上翻到头点一下，前面的还会出来。这是酒馆自己的设置，原版布局里也算数。', { lineHeight: '1.7', padding: '0 2px' }));
    }
    box.append(el('div', { className: 'xfw-main', textContent: '去聊天里看看', style: { flex: 'none' }, onclick: closePanel }));
  }
  // 收纳箱：扩展菜单里哪些收起来
  function boxPage(pane, back) {
    pane.innerHTML = '';
    wbHeader(pane, '扩展收纳箱', back);
    const box = el('div', { className: 'xfw-scroll', style: { overflowY: 'auto', flex: '1', minHeight: '0', padding: '4px 0 14px' } });
    pane.append(box);
    const face = (x) => {
      const src = x.node.querySelector('.extensionsMenuExtensionButton, svg, img, i, [class*="fa-"]');
      const k = src?.cloneNode(true);
      for (const y of k ? [k, ...k.querySelectorAll('[id]')] : []) y.removeAttribute('id');
      return el('span', { className: 'xfw-foldico' }, k ? [k] : []);
    };
    const paint = () => {
      const all = menuItems();
      const list = all.filter(inBox).concat(all.filter((x) => !inBox(x)));
      const n = el('span');
      const count = () => { n.textContent = `收着 ${all.filter(inBox).length} / ${all.length} 个`; };
      count();
      box.replaceChildren(
        bunSay('打了勾的收进输入框左边 ＋ 里的「收纳箱」，点开才看得到；没打勾的直接露在外面。', { padding: '2px 2px 10px', lineHeight: '1.75' }),
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 2px 8px', fontSize: '0.88em' } }, [n, linkText('恢复成默认的', () => {
          set({ box: {} });
          live?.sortMenu?.();
          paint();
        })]),
        ...list.map((x) => {
          const tick = el('input', { type: 'checkbox', checked: inBox(x) });
          tick.addEventListener('change', () => {
            const next = { ...(cfg().box || {}) };
            if (tick.checked === x.native) delete next[x.key]; // 跟默认一样的不用记
            else next[x.key] = tick.checked;
            Feel.tick();
            set({ box: next });
            live?.sortMenu?.();
            count();
          });
          return el('label', { className: 'xfw-foldrow' }, [face(x), el('span', { textContent: x.name }), x.native ? el('small', { textContent: '酒馆自带' }) : null, tick].filter(Boolean));
        }),
      );
    };
    paint();
  }
  // 从聊天界面直接来这一页
  const openPage = async () => {
    await openSettings();
    page(Hub.panes.settings, () => showTab('now'));
  };
  return { init, learn, cfg, set, sync, page, openPage, on: () => !!live };
})();
//  小兔布局 · 完

function hideOptionsMenu() {
  const o = doc.getElementById('options');
  if (!o) return;
  const $ = P.jQuery || P.$;
  if ($) $(o).hide();
  else o.style.display = 'none';
}
function injectMenu() {
  const content = doc.querySelector('#options .options-content');
  if (!content) return false;
  content.querySelectorAll('.xfw-menu-ext').forEach((n) => n.remove());
  const item = el('a', {
    className: 'xfw-menu-ext',
    onclick: (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      hideOptionsMenu();
      openPanel();
    },
  }, [el('i', { className: 'fa-lg fa-solid fa-toolbox' }), el('span', { textContent: MENU_LABEL }), el('span', { className: 'xfw-dot' })]);
  const anchor = doc.getElementById('option_select_chat');
  if (anchor && anchor.parentElement === content) anchor.after(item);
  else content.append(item);
  return true;
}

async function readManifest() {
  try {
    const res = await P.fetch(new URL('manifest.json', EXT_URL), { cache: 'no-cache' });
    return res.ok ? await res.json() : {};
  } catch (e) {
    return {};
  }
}

// 扩展设置（三个方块 → 右栏）里的一块：版本号、打开按钮、酒馆助手在不在
function buildSettings(version) {
  const host = doc.getElementById('extensions_settings2') || doc.getElementById('extensions_settings');
  if (!host) return;
  host.querySelectorAll('.xfw-ext-settings').forEach((n) => n.remove());
  const status = el('div', { className: 'xfw-ext-status' });
  const paintStatus = () => {
    const ok = !!P.TavernHelper;
    status.textContent = ok ? '✓ 酒馆助手已连接，世界书页可以用' : '✕ 没找到酒馆助手：世界书页和换头像会用不了，其他页签照常';
    status.classList.toggle('xfw-bad', !ok);
  };
  paintStatus();
  const wrap = el('div', { className: 'xfw-ext-settings' }, [
    el('div', { className: 'inline-drawer' }, [
      el('div', { className: 'inline-drawer-toggle inline-drawer-header' }, [
        el('b', { textContent: `工作台 v${version || '?'}` }),
        el('div', { className: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }),
      ]),
      el('div', { className: 'inline-drawer-content' }, [
        el('div', { className: 'xfw-ext-row' }, [
          el('div', {
            className: 'menu_button menu_button_icon',
            onclick: () => {
              paintStatus();
              openPanel();
            },
          }, [el('i', { className: 'fa-solid fa-toolbox' }), el('span', { textContent: '打开工作台' })]),
          el('div', { className: 'menu_button menu_button_icon', onclick: () => onUpdateClick() },
            [el('i', { className: 'fa-solid fa-arrows-rotate' }), el('span', { textContent: '检查更新' })]),
        ]),
        el('div', { className: 'xfw-ext-upd' }),
        status,
        el('div', {
          className: 'xfw-ext-hint',
          textContent: '平时从聊天框左边的 ☰ 菜单进。有新版本时，工作台右上角的 🔄 会冒红点，点一下就更新，更新完自动刷新。',
        }),
      ]),
    ]),
  ]);
  host.append(wrap);
}

// 脚本版还开着的话，☰ 菜单里会有两个「工作台」：提醒一次去关掉
function warnOldScript() {
  let warned = false;
  const check = () => {
    if (warned || !doc.querySelector('#options .xfw-menu')) return;
    warned = true;
    const t = P.toastr;
    const msg = '酒馆助手里的旧版「工作台」脚本还开着，☰ 菜单里会出现两个。去 酒馆助手 → 脚本库 把它关掉就好（数据是同一份，关掉不会丢）。';
    if (t) t.warning(msg, '工作台', { timeOut: 15000, extendedTimeOut: 5000 });
    else console.warn('[工作台]', msg);
  };
  setTimeout(check, 4000);
  setTimeout(check, 15000);
}

async function init() {
  Skins.load(); // 内置皮肤先在后台读好
  Feel.init();
  let tries = 0;
  const attempt = () => {
    if (injectMenu()) return;
    if (++tries < 10) setTimeout(attempt, 1000);
    else toast('warning', '☰ 菜单里没找到位置，可以在 扩展 → 工作台 里点「打开工作台」');
  };
  attempt();
  Shell.init();
  try {
    Cards.init?.();
  } catch (e) { /* 只影响版本夹跟着改名 */ }
  try {
    hookCompanion();
    Bind.init();
  } catch (e) {
    console.warn('[工作台] 陪伴统计没挂上', e);
  }
  const manifest = await readManifest();
  Upd.version = String(manifest.version || '');
  buildSettings(manifest.version);
  paintUpdate();
  warnOldScript();
  showWhatsNew(Upd.version);
  // 酒馆打开一会儿以后悄悄查一次更新：有新版本的话 ☰ 菜单的「工作台」旁边和面板右上角会冒红点
  setTimeout(() => checkUpdate(), 20000);
  console.log(`[工作台] v${manifest.version || '?'} 已加载`);
}

// 更新完刷新后：说一下这次更新了什么（每个版本只说一次）
function showWhatsNew(version) {
  if (!version) return;
  const SEEN_KEY = 'xfw_seen_version';
  const seen = lsGet(SEEN_KEY, '');
  lsSet(SEEN_KEY, version);
  if (seen === version || !WHATS_NEW[version]) return;
  const t = P.toastr;
  const msg = WHATS_NEW[version];
  setTimeout(() => {
    if (t) t.success(msg, `工作台已更新到 v${version}`, { timeOut: 12000, extendedTimeOut: 4000 });
    else console.log('[工作台]', version, msg);
  }, 1500);
}

const $ready = P.jQuery || P.$;
if ($ready) $ready(() => init());
else if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => init());
else init();
