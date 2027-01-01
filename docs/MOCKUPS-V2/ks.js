// 지식 스튜디오 목업 2판 — 공용 셸.
// 각 화면은 <body data-verb="넣기" data-page="repo.html"> 와 <main> 내용만 쓴다.
// 이 파일이 상단 바(다섯 묶음), 왼쪽 그릇(버킷) 목록, 묶음 안 탭을 그려 넣는다.
(function () {
  var VERBS = [
    { name: '오늘', href: 'home.html', pages: [] },
    { name: '넣기', href: 'add.html', pages: [
      ['add.html', '한눈에'], ['repo.html', '코드 저장소'], ['docs.html', '문서와 링크'], ['note.html', '노트'], ['review.html', '검수']] },
    { name: '찾기', href: 'search.html', pages: [] },
    { name: '보기', href: 'graph.html', pages: [
      ['graph.html', '그래프'], ['code.html', '코드 그래프'], ['wiki.html', '위키'], ['data.html', '데이터와 질의'], ['report.html', '리포트']] },
    { name: '에이전트', href: 'agents.html', pages: [] },
    { name: '관리', href: 'buckets.html', pages: [
      ['buckets.html', '버킷과 통합'], ['stores.html', '스토어와 백업'], ['tags.html', '태그'], ['alerts.html', '알림'], ['settings.html', '설정']] }
  ];
  // 예시 자료 — 그릇(버킷=스토어=프로세스) 넷.
  var VESSELS = [
    { name: '결제 서비스 코드', kind: '코드', count: '12,480', state: '' },
    { name: '설계 문서', kind: '지식', count: '3,112', state: '' },
    { name: '내 노트', kind: '개인', count: '894', state: '' },
    { name: '옛 모바일 앱', kind: '코드', count: '5,207', state: 'idle' }
  ];
  var body = document.body;
  var verb = body.dataset.verb || '오늘';
  var page = body.dataset.page || '';
  var bare = body.dataset.shell === 'none';
  var main = document.querySelector('main');
  if (!main || bare) return;

  function el(tag, attrs, html) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (html != null) n.innerHTML = html;
    return n;
  }

  var top = el('header', { class: 'ks-top' });
  top.appendChild(el('a', { class: 'ks-mark', href: 'home.html', 'aria-label': '지식 스튜디오 홈' },
    '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M4 9c0-2.2 4-4 9-4s9 1.8 9 4v8c0 2.2-4 4-9 4s-9-1.8-9-4z" fill="none" stroke="#4fd1c1" stroke-width="2"/><ellipse cx="13" cy="9" rx="9" ry="4" fill="#4fd1c1" opacity=".28"/><circle cx="9.5" cy="14.5" r="1.6" fill="#fff"/><circle cx="16.5" cy="13" r="1.6" fill="#fff"/><circle cx="13.5" cy="17.5" r="1.6" fill="#fff"/><path d="M9.5 14.5 16.5 13l-3 4.5z" fill="none" stroke="#fff" stroke-width="1"/></svg>지식 스튜디오'));
  var nav = el('nav', { class: 'ks-verbs', 'aria-label': '주 메뉴' });
  VERBS.forEach(function (v) {
    var a = el('a', { href: v.href }, v.name);
    if (v.name === verb) a.setAttribute('aria-current', 'true');
    nav.appendChild(a);
  });
  top.appendChild(nav);
  top.appendChild(el('a', { class: 'ks-find', href: 'search.html' }, '지식 찾기<kbd>⌘K</kbd>'));
  top.appendChild(el('a', { class: 'ks-bell', href: 'alerts.html' }, '알림<b>3</b>'));

  var rail = el('aside', { class: 'ks-rail', 'aria-label': '버킷' });
  rail.appendChild(el('h3', {}, '버킷'));
  VESSELS.forEach(function (v, i) {
    var a = el('a', { class: 'ks-vessel', href: 'buckets.html', title: v.kind + ' 버킷' },
      '<span class="dot ' + v.state + '" title="' + (v.state === 'idle' ? '보관됨' : '프로세스 동작 중') + '"></span><span>' + v.name + '</span><span class="count">' + v.count + '</span>');
    if (body.dataset.vessel === String(i)) a.setAttribute('aria-current', 'true');
    rail.appendChild(a);
  });
  rail.appendChild(el('a', { class: 'ks-vessel', href: 'buckets.html' }, '<span></span><span class="muted">버킷 추가</span><span></span>'));
  rail.appendChild(el('p', { class: 'mode' }, '통합 방식 <b>논리적</b><br><span class="muted small">버킷마다 따로 담고, 찾을 때 함께 묻습니다.</span>'));

  var wrap = el('div', { class: 'ks-body' });
  body.insertBefore(top, body.firstChild);
  main.parentNode.insertBefore(wrap, main);
  wrap.appendChild(rail);
  main.classList.add('ks-main');
  wrap.appendChild(main);

  var current = VERBS.filter(function (v) { return v.name === verb; })[0];
  if (current && current.pages.length) {
    var sub = el('nav', { class: 'ks-sub', 'aria-label': verb + ' 안 화면' });
    current.pages.forEach(function (p) {
      var a = el('a', { href: p[0] }, p[1]);
      if (p[0] === page) a.setAttribute('aria-current', 'true');
      sub.appendChild(a);
    });
    main.insertBefore(sub, main.firstChild);
  }

  // 이 화면을 만드는 작업 — 구현 계획(plan/plan-data.js)과 같은 자료를 읽어 화면 아래에 띠로 보인다.
  var ST = { '없음': 'none', '형식만': 'form', '일부': 'part', '동작': 'work' };
  var ds = el('script', { src: 'plan/plan-data.js' });
  ds.onload = function () {
    var P = window.PLAN;
    if (!P || !P.units || !page) return;
    var mine = P.units.filter(function (u) { return (u.screens || []).indexOf(page) >= 0; });
    if (!mine.length) return;
    var css = el('link', { rel: 'stylesheet', href: 'plan/plan.css' });
    document.head.appendChild(css);
    var box = el('section', { class: 'panel flush', 'aria-label': '이 화면을 만드는 작업', style: 'margin-top:40px;border-color:#9db6e4' });
    var head = el('div', { class: 'panel-head', style: 'padding:14px 18px 0' });
    head.appendChild(el('h2', {}, '이 화면을 만드는 작업'));
    head.appendChild(el('a', { class: 'small', href: 'plan/index.html#bridge' }, '구현 계획 전체 지도'));
    box.appendChild(head);
    var grid = el('div', { class: 'bridge' });
    mine.forEach(function (u) {
      var left = el('div', { class: 'job' });
      var a = el('a', { class: 'ulink', href: 'plan/unit.html?k=' + u.id });
      var b = el('b', {}); b.textContent = u.id; a.appendChild(b); a.appendChild(document.createTextNode(u.name));
      left.appendChild(a);
      var meta = el('div', { class: 'meta' });
      var st = el('span', { class: 'st ' + (ST[u.now && u.now.state] || 'form') }); st.textContent = (u.now && u.now.state) || '미확인';
      meta.appendChild(st);
      var ph = el('span', { class: 'small muted' }); ph.textContent = '단계 ' + u.phase + ' · 크기 ' + (u.size || '미정');
      meta.appendChild(ph);
      left.appendChild(meta);
      grid.appendChild(left);
      grid.appendChild(el('div', { class: 'arrow', 'aria-hidden': 'true' }, '▶'));
      var right = el('div', { class: 'scr' });
      var links = (u.screenLink || []).filter(function (s) { return s.screen === page; });
      if (!links.length) { var p0 = el('span', { class: 'small muted' }); p0.textContent = '이 화면의 어느 부분과 이어지는지는 계획 쪽에서 봅니다.'; right.appendChild(p0); }
      links.forEach(function (s) {
        var row = el('p', { class: 'small' });
        var k = el('b', {}); k.textContent = s.part + '  ';
        row.appendChild(k); row.appendChild(document.createTextNode(s.needs));
        right.appendChild(row);
      });
      grid.appendChild(right);
    });
    box.appendChild(grid);
    main.appendChild(box);
  };
  document.head.appendChild(ds);

  // 작은 상호작용: 눌러 켜고 끄는 것, 묶음 안 하나 고르기, 알림 글.
  var toast = el('div', { class: 'toast', role: 'status' });
  body.appendChild(toast);
  window.ksToast = function (msg) {
    toast.textContent = msg; toast.classList.add('show');
    clearTimeout(window.__ksT); window.__ksT = setTimeout(function () { toast.classList.remove('show'); }, 2200);
  };
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-toast], .switch, .seg button, [data-show]');
    if (!t) return;
    if (t.matches('.switch')) t.setAttribute('aria-checked', t.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
    if (t.matches('.seg button')) {
      Array.prototype.forEach.call(t.parentNode.children, function (b) { b.setAttribute('aria-pressed', 'false'); });
      t.setAttribute('aria-pressed', 'true');
    }
    if (t.dataset.show) {
      var group = t.dataset.group;
      if (group) Array.prototype.forEach.call(document.querySelectorAll('[data-pane="' + group + '"]'), function (p) { p.hidden = true; });
      var target = document.getElementById(t.dataset.show);
      if (target) target.hidden = false;
    }
    if (t.dataset.toast) window.ksToast(t.dataset.toast);
  });
})();
