/* =====================================================================
   量化方块 · 统一启动门禁
   1) 进入前必须填写用户自己的 DeepSeek API Key（仅存本机 localStorage）
   2) 每次进入都会弹出作者 QQ 交流群 / QQ 号
   3) 右下角常驻「API / 交流群」入口
   ===================================================================== */
(function () {
  'use strict';

  var LS_KEY = 'quant_bricks_ds_key';
  var QQ_GROUP = '436722844';
  var QQ_NUMBER = '207442662';

  /* ---------- 读取 / 保存 ---------- */
  function getDSKey() {
    try { return (localStorage.getItem(LS_KEY) || '').trim(); } catch (e) { return ''; }
  }
  function saveDSKey(k) {
    try { localStorage.setItem(LS_KEY, k); return true; } catch (e) { return false; }
  }
  function validKey(k) {
    return /^sk-[A-Za-z0-9_\-]{16,}$/.test(k);
  }
  function copyTxt(t, btn) {
    var done = function () {
      if (!btn) return;
      var old = btn.textContent;
      btn.textContent = '✓ 已复制';
      setTimeout(function () { btn.textContent = old; }, 1200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(done).catch(function () { fallback(); });
    } else { fallback(); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) {}
      document.body.removeChild(ta);
    }
  }

  /* ---------- 样式 ---------- */
  function injectStyle() {
    if (document.getElementById('dq-gate-style')) return;
    var css = ''
      + '#dqGate,#dqContact{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;padding:18px;'
      + 'background:rgba(2,4,12,.82);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);font-family:var(--fontB,"Microsoft YaHei",sans-serif)}'
      + '#dqContact{z-index:100000}'
      + '#dqGate.show,#dqContact.show{display:flex}'
      + '.dq-card{width:min(470px,94vw);max-height:92vh;overflow:auto;position:relative;border-radius:18px;padding:28px 30px 24px;'
      + 'background:linear-gradient(160deg,var(--deepA,#101a34),var(--deepB,#070d1e));border:1px solid var(--border,rgba(0,229,255,.2));'
      + 'box-shadow:0 0 0 1px rgba(255,255,255,.03),0 24px 80px rgba(0,0,0,.6),0 0 60px rgba(var(--cyan-rgb,0,229,255),.16)}'
      + '.dq-badge{width:54px;height:54px;margin:0 auto 14px;border-radius:50%;display:flex;align-items:center;justify-content:center;'
      + 'font-family:var(--fontH,Orbitron),sans-serif;font-size:24px;font-weight:900;color:var(--cyan,#00e5ff);'
      + 'border:1.5px solid var(--cyan,#00e5ff);box-shadow:0 0 24px rgba(var(--cyan-rgb,0,229,255),.35),inset 0 0 18px rgba(var(--cyan-rgb,0,229,255),.12)}'
      + '.dq-title{text-align:center;font-family:var(--fontH,Orbitron),sans-serif;font-size:18px;font-weight:800;letter-spacing:2px;color:var(--text,#e8f0ff)}'
      + '.dq-sub{text-align:center;font-size:12px;line-height:1.8;color:var(--text2,#9db4e0);margin:8px 0 18px}'
      + '.dq-steps{background:rgba(0,0,0,.16);border:1px solid rgba(255,255,255,.06);border-radius:10px;padding:10px 14px;margin-bottom:16px}'
      + '.dq-steps div{font-size:11px;line-height:2;color:var(--text2,#9db4e0)}'
      + '.dq-steps b{color:var(--cyan,#00e5ff)}'
      + '.dq-label{display:block;font-size:10px;letter-spacing:2px;color:var(--dim,#5a6c96);margin-bottom:6px;font-family:var(--fontH,Orbitron),sans-serif}'
      + '.dq-input{width:100%;box-sizing:border-box;background:rgba(0,0,0,.35);border:1px solid var(--border,rgba(0,229,255,.2));color:var(--text,#e8f0ff);'
      + 'font-size:14px;padding:11px 13px;border-radius:9px;outline:none;font-family:Consolas,monospace;letter-spacing:.5px;transition:border-color .25s,box-shadow .25s}'
      + '.dq-input:focus{border-color:var(--cyan,#00e5ff);box-shadow:0 0 0 3px rgba(var(--cyan-rgb,0,229,255),.12)}'
      + '.dq-err{display:none;color:#ff4d6a;font-size:11px;line-height:1.7;margin:8px 0 0}'
      + '.dq-err.show{display:block}'
      + '.dq-btn{width:100%;margin-top:14px;padding:12px;border:none;border-radius:9px;cursor:pointer;font-size:13px;font-weight:700;letter-spacing:2px;'
      + 'color:var(--btnTxt,#021018);background:linear-gradient(135deg,var(--cyan,#00e5ff),var(--pink,#ff2fd6));'
      + 'font-family:var(--fontH,Orbitron),sans-serif;box-shadow:0 6px 24px rgba(var(--cyan-rgb,0,229,255),.25);transition:transform .2s,box-shadow .2s}'
      + '.dq-btn:hover{transform:translateY(-1px);box-shadow:0 8px 30px rgba(var(--cyan-rgb,0,229,255),.4)}'
      + '.dq-btn.ghost{background:rgba(255,255,255,.06);color:var(--text,#e8f0ff);border:1px solid var(--border,rgba(255,255,255,.14));box-shadow:none;'
      + 'font-family:var(--fontB,"Microsoft YaHei",sans-serif);font-weight:500;letter-spacing:1px;margin-top:9px}'
      + '.dq-note{font-size:10px;line-height:1.8;color:var(--dim,#5a6c96);margin-top:12px;text-align:center}'
      + '.dq-note a{color:var(--cyan,#00e5ff);text-decoration:none}'
      + '.dq-foot{margin-top:14px;padding-top:12px;border-top:1px dashed rgba(255,255,255,.08);text-align:center;font-size:10px;color:var(--dim,#5a6c96);letter-spacing:.5px}'
      + '.dq-foot b{color:var(--gold,#ffd60a);letter-spacing:1px}'
      + '.dq-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;margin-top:10px;border-radius:10px;'
      + 'background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.07)}'
      + '.dq-row .k{font-size:10px;letter-spacing:1px;color:var(--dim,#5a6c96);font-family:var(--fontH,Orbitron),sans-serif}'
      + '.dq-row .v{display:flex;align-items:center;gap:9px;font-family:Consolas,monospace;font-size:16px;font-weight:700;color:var(--gold,#ffd60a);letter-spacing:1px}'
      + '.dq-copy{background:rgba(var(--cyan-rgb,0,229,255),.12);border:1px solid rgba(var(--cyan-rgb,0,229,255),.35);color:var(--cyan,#00e5ff);'
      + 'font-size:10px;padding:4px 9px;border-radius:6px;cursor:pointer;transition:.2s;white-space:nowrap}'
      + '.dq-copy:hover{background:rgba(var(--cyan-rgb,0,229,255),.22)}'
      + '.dq-float{position:fixed;right:14px;bottom:72px;z-index:9990;display:flex;flex-direction:column;gap:7px;align-items:flex-end}'
      + '.dq-float button{border:1px solid var(--border,rgba(0,229,255,.2));background:rgba(var(--bg-rgb,5,8,20),.78);color:var(--text2,#9db4e0);'
      + 'font-size:10px;letter-spacing:1px;padding:6px 10px;border-radius:999px;cursor:pointer;backdrop-filter:blur(8px);transition:.22s}'
      + '.dq-float button:hover{color:var(--cyan,#00e5ff);border-color:var(--cyan,#00e5ff);box-shadow:0 0 14px rgba(var(--cyan-rgb,0,229,255),.3)}'
      + '@media(max-width:520px){.dq-card{padding:22px 20px 18px}.dq-row .v{font-size:14px}}';
    var st = document.createElement('style');
    st.id = 'dq-gate-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ---------- 门禁 ---------- */
  function ensureGate() {
    var el = document.getElementById('dqGate');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'dqGate';
    el.innerHTML = ''
      + '<div class="dq-card">'
      +   '<div class="dq-badge">Δ</div>'
      +   '<div class="dq-title">进入量化方块</div>'
      +   '<div class="dq-sub">首次使用请填写你自己的 DeepSeek API Key<br>本项目不内置任何 Key，Key 只保存在你自己的浏览器</div>'
      +   '<div class="dq-steps">'
      +     '<div><b>01</b> 打开 platform.deepseek.com 注册并创建 API Key</div>'
      +     '<div><b>02</b> 复制形如 sk-xxxxxxxx 的 Key 粘贴到下方</div>'
      +     '<div><b>03</b> 保存后仅存本机浏览器，下次自动进入</div>'
      +   '</div>'
      +   '<label class="dq-label">DEEPSEEK API KEY</label>'
      +   '<input class="dq-input" id="dqKeyInput" type="password" placeholder="sk-..." autocomplete="off" spellcheck="false">'
      +   '<div class="dq-err" id="dqKeyErr"></div>'
      +   '<button class="dq-btn" id="dqKeySave">保存并进入 →</button>'
      +   '<div class="dq-note">Key 只保存在本机浏览器 localStorage，不会上传到任何服务器 · '
      +     '<a href="https://platform.deepseek.com" target="_blank" rel="noopener">获取 Key ↗</a></div>'
      +   '<div class="dq-foot">技术交流 · QQ 群 <b>' + QQ_GROUP + '</b> · 作者 QQ <b>' + QQ_NUMBER + '</b></div>'
      + '</div>';
    document.body.appendChild(el);
    document.getElementById('dqKeySave').onclick = function () {
      var inp = document.getElementById('dqKeyInput');
      var err = document.getElementById('dqKeyErr');
      var k = (inp.value || '').trim();
      if (!validKey(k)) {
        err.textContent = '格式不正确：DeepSeek Key 应以 sk- 开头且长度≥20，请检查后重试。';
        err.classList.add('show');
        inp.focus();
        return;
      }
      if (!saveDSKey(k)) {
        err.textContent = '浏览器禁用了本地存储，无法保存 Key。请关闭无痕模式或允许 localStorage。';
        err.classList.add('show');
        return;
      }
      err.classList.remove('show');
      hideGate();
      showContact();
    };
    document.getElementById('dqKeyInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('dqKeySave').click();
    });
    return el;
  }
  function openKeyGate() {
    injectStyle();
    var el = ensureGate();
    var inp = document.getElementById('dqKeyInput');
    var cur = getDSKey();
    if (cur && !inp.value) inp.value = cur;
    el.classList.add('show');
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 80);
  }
  function hideGate() {
    var el = document.getElementById('dqGate');
    if (el) el.classList.remove('show');
  }

  /* ---------- QQ 弹窗（每次进入都弹） ---------- */
  function ensureContact() {
    var el = document.getElementById('dqContact');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'dqContact';
    el.innerHTML = ''
      + '<div class="dq-card">'
      +   '<div class="dq-badge">✓</div>'
      +   '<div class="dq-title">欢迎使用量化方块</div>'
      +   '<div class="dq-sub">真实日线回测 · 收益像俄罗斯方块一样堆叠<br>遇到问题或想交流量化，欢迎加入作者交流群</div>'
      +   '<div class="dq-row"><div><div class="k">QQ 交流群</div><div class="v">' + QQ_GROUP + '</div></div>'
      +     '<button class="dq-copy" id="dqCopyG">复制群号</button></div>'
      +   '<div class="dq-row"><div><div class="k">作者 QQ</div><div class="v">' + QQ_NUMBER + '</div></div>'
      +     '<button class="dq-copy" id="dqCopyQ">复制 QQ</button></div>'
      +   '<button class="dq-btn" id="dqContactOk">开始使用 →</button>'
      +   '<div class="dq-note">加群可获取后续更新 · 反馈 Bug · 交流策略</div>'
      + '</div>';
    document.body.appendChild(el);
    document.getElementById('dqCopyG').onclick = function () { copyTxt(QQ_GROUP, this); };
    document.getElementById('dqCopyQ').onclick = function () { copyTxt(QQ_NUMBER, this); };
    document.getElementById('dqContactOk').onclick = hideContact;
    el.addEventListener('click', function (e) { if (e.target === el) hideContact(); });
    return el;
  }
  function showContact() {
    injectStyle();
    ensureContact().classList.add('show');
  }
  function hideContact() {
    var el = document.getElementById('dqContact');
    if (el) el.classList.remove('show');
  }

  /* ---------- 右下角常驻入口 ---------- */
  function injectFloat() {
    if (document.getElementById('dqFloat')) return;
    var box = document.createElement('div');
    box.id = 'dqFloat';
    box.className = 'dq-float';
    box.innerHTML = '<button id="dqFloatApi">🔑 API</button><button id="dqFloatQq">📮 交流群</button>';
    document.body.appendChild(box);
    document.getElementById('dqFloatApi').onclick = openKeyGate;
    document.getElementById('dqFloatQq').onclick = function () { showContact(); };
  }

  /* ---------- 启动 ---------- */
  function boot() {
    injectStyle();
    if (!getDSKey()) {
      openKeyGate();
    } else {
      showContact();
    }
    injectFloat();
  }

  window.getDSKey = getDSKey;
  window.openKeyGate = openKeyGate;
  window.showContact = showContact;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
