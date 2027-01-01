/* 지식 스튜디오 구현 계획 — plan-data.js 의 window.PLAN 을 읽어 세 쪽을 그린다.
   <body data-page="map | unit | decide">. 글은 모두 textContent 로 넣는다. */
(function () {
  var P = window.PLAN;
  var body = document.body;
  var page = body.dataset.page;

  var WHO = { sol: 'Codex gpt-6.2-sol', astra: 'Codex gpt-6.3-astra', opus: 'Claude Opus 5.6' };
  var WHO_SHORT = { sol: 'sol', astra: 'astra', opus: 'Opus' };
  var SCREEN = {
    'home.html': '오늘', 'start.html': '첫 실행', 'add.html': '넣기', 'repo.html': '코드 저장소', 'docs.html': '문서와 링크',
    'note.html': '노트', 'review.html': '검수', 'search.html': '찾기', 'graph.html': '그래프', 'code.html': '코드 그래프',
    'wiki.html': '위키', 'report.html': '리포트', 'data.html': '데이터 표', 'agents.html': '에이전트 연결',
    'buckets.html': '버킷', 'stores.html': '스토어', 'tags.html': '태그', 'alerts.html': '알림', 'settings.html': '설정'
  };
  var ST = { '없음': 'none', '형식만': 'form', '일부': 'part', '동작': 'work' };

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') el.className = attrs[k]; else el.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) return c.forEach(function (x) { add(el, x); });
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function whos(list, showAll) {
    var keys = showAll ? ['sol', 'astra', 'opus'] : (list || []);
    return h('span', { class: 'whos' }, keys.map(function (k) {
      var on = (list || []).indexOf(k) >= 0;
      return h('span', { class: 'who ' + (on ? k : 'off'), title: WHO[k] + (on ? '' : ' — 이 안에는 없음') }, WHO_SHORT[k] || k);
    }));
  }
  function state(s) { return h('span', { class: 'st ' + (ST[s] || 'form') }, s || '미확인'); }
  function unitOf(id) { return (P.units || []).filter(function (u) { return u.id === id; })[0]; }
  function ulink(id, main) {
    var u = unitOf(id);
    return h('a', { class: 'ulink' + (main ? ' main' : ''), href: 'unit.html?k=' + id }, h('b', null, id), u ? u.name : '');
  }
  function slink(file) { return h('a', { href: '../' + file }, SCREEN[file] || file); }
  function panel(title, side) {
    var p = h('section', { class: 'panel' });
    if (title) p.appendChild(h('div', { class: 'panel-head' }, h('h2', null, title), side || null));
    for (var i = 2; i < arguments.length; i++) add(p, arguments[i]);
    return p;
  }

  // 상단 띠
  var top = h('header', { class: 'ks-top pl-top' },
    h('a', { class: 'ks-mark', href: 'index.html' }, '지식 스튜디오 구현 계획'),
    h('nav', { class: 'ks-verbs', 'aria-label': '계획 쪽' },
      [['map', 'index.html', '전체 지도'], ['unit', 'unit.html?k=K01', '기능별 작업'], ['decide', 'decisions.html', '정할 것']].map(function (v) {
        var a = h('a', { href: v[1] }, v[2]);
        if (v[0] === page) a.setAttribute('aria-current', 'page');
        return a;
      })),
    h('a', { class: 'back', href: '../index.html' }, '목업 화면 보기'));
  body.insertBefore(top, body.firstChild);
  var main = h('main', { class: 'pl-main' });
  body.appendChild(main);

  if (!P || !P.units) {
    main.appendChild(h('div', { class: 'note warn' }, '계획 자료(plan-data.js)를 읽지 못했습니다.'));
    return;
  }

  if (page === 'map') renderMap();
  else if (page === 'unit') renderUnit();
  else if (page === 'decide') renderDecide();

  // ── 전체 지도 ─────────────────────────────
  function renderMap() {
    var splits = P.units.reduce(function (n, u) { return n + (u.split || []).length; }, 0);
    main.appendChild(h('div', null,
      h('h1', null, '목업의 화면을 실제로 움직이게 하는 작업'),
      h('p', { class: 'lede' }, '세 모델이 서로의 답을 보지 않고 각자 계획을 냈고, 그 셋을 맞대어 합쳤습니다. 셋이 같은 말을 한 곳과 갈린 곳을 나눠 적었고, 갈린 곳에는 누가 무엇을 주장했는지 그대로 남겼습니다.')));

    main.appendChild(h('div', { class: 'made' },
      ['sol', 'astra', 'opus'].map(function (k) {
        var n = P.units.reduce(function (c, u) {
          return c + (u.steps || []).filter(function (s) { return (s.who || []).indexOf(k) >= 0; }).length;
        }, 0);
        return h('div', { class: 'panel' }, h('div', { class: 'spread' }, h('h3', null, WHO[k]), whos([k])),
          h('p', { class: 'small muted' }, '독립 계획안 1부. 합친 할 일 가운데 ' + n + '개를 이 안이 제안했습니다.'));
      })));

    main.appendChild(h('div', { class: 'grid cols-4' },
      stat(P.units.length, '기능별 작업'), stat((P.phases || []).length, '단계'),
      stat(splits, '세 안이 갈린 곳'), stat((P.decisions || []).length, '사용자가 정할 것')));

    main.appendChild(panel('합친 방침', null, h('div', { class: 'stack' }, (P.policy || []).map(function (p) {
      return h('div', null,
        h('div', { class: 'spread' }, h('h3', null, p.title), whos(p.agree, true)),
        h('p', null, p.body),
        (p.split || []).map(function (s) {
          return h('p', { class: 'small muted' }, whos([s.who]), ' 다르게 본 점: ' + s.says);
        }));
    }))));

    main.appendChild(panel('단계', h('span', { class: 'small muted' }, '앞 단계의 확인이 끝나야 다음 단계의 바탕으로 씁니다'),
      h('div', { class: 'road' }, (P.phases || []).map(function (ph) {
        var mains = P.units.filter(function (u) { return u.phase === ph.id; }).map(function (u) { return u.id; });
        var others = (ph.units || []).filter(function (id) { return mains.indexOf(id) < 0; });
        return h('div', { class: 'leg', id: ph.id },
          h('div', { class: 'mark' }, h('b', null, ph.id), h('i')),
          h('div', { class: 'body' },
            h('h3', null, ph.name),
            h('div', { class: 'chips' }, mains.map(function (id) { return ulink(id, true); }), others.map(function (id) { return ulink(id); })),
            h('dl', null,
              h('dt', null, '끝나면 보이는 것'), h('dd', null, ph.userSees),
              h('dt', null, '끝났다는 판정'), h('dd', null, ph.verify),
              h('dt', null, '세 안의 어느 단계'), h('dd', { class: 'small' }, ['sol', 'astra', 'opus'].map(function (k) {
                return ph.from && ph.from[k] ? [whos([k]), ' ' + ph.from[k] + '  '] : null;
              })))));
      }))));

    // 화면 ↔ 작업
    var br = h('div', { class: 'bridge' },
      h('div', { class: 'h' }, '목업 화면'), h('div', { class: 'h' }), h('div', { class: 'h' }, '이 화면을 움직이게 하는 작업'));
    Object.keys(SCREEN).forEach(function (file) {
      var us = P.units.filter(function (u) { return (u.screens || []).indexOf(file) >= 0; });
      br.appendChild(h('div', { class: 'scr' }, slink(file), h('div', { class: 'small muted mono' }, file)));
      br.appendChild(h('div', { class: 'arrow', 'aria-hidden': 'true' }, '◀▶'));
      br.appendChild(h('div', { class: 'job' }, us.length
        ? h('div', { class: 'chips' }, us.map(function (u) { return ulink(u.id); }))
        : h('span', { class: 'small muted' }, '이 화면에 이어진 작업이 자료에 없습니다')));
    });
    main.appendChild(h('section', { class: 'panel flush', id: 'bridge' },
      h('div', { class: 'panel-head', style: 'padding:16px 18px 0' }, h('h2', null, '화면과 작업이 이어지는 곳'),
        h('span', { class: 'small muted' }, '화면 이름을 누르면 목업으로, 작업을 누르면 계획으로 갑니다')), br));

    // 작업 표
    var tb = h('tbody');
    P.units.forEach(function (u) {
      tb.appendChild(h('tr', null,
        h('td', { class: 'tight' }, h('a', { href: 'unit.html?k=' + u.id }, h('b', null, u.id))),
        h('td', null, h('a', { href: 'unit.html?k=' + u.id }, u.name)),
        h('td', { class: 'tight' }, state(u.now && u.now.state)),
        h('td', { class: 'tight' }, h('a', { href: '#' + u.phase }, u.phase)),
        h('td', { class: 'tight' }, u.size || ''),
        h('td', { class: 'tight num' }, (u.split || []).length),
        h('td', { class: 'tight num' }, (u.decide || []).length),
        h('td', null, (u.screens || []).map(function (f, i) { return [i ? ', ' : '', slink(f)]; }))));
    });
    main.appendChild(h('section', { class: 'panel flush' },
      h('div', { class: 'panel-head', style: 'padding:16px 18px 0' }, h('h2', null, '기능별 작업'),
        h('span', { class: 'small muted' }, '지금 상태는 요구사항 원본 기준 재실측(v0.282) 결과입니다')),
      h('table', { class: 'tbl' }, h('thead', null, h('tr', null,
        ['번호', '작업', '지금 상태', '단계', '크기', '갈린 곳', '정할 것', '이어진 화면'].map(function (t) { return h('th', null, t); }))), tb)));
  }
  function stat(n, label) { return h('div', { class: 'panel' }, h('div', { class: 'stat' }, h('span', { class: 'num', style: 'font-size:1.7rem' }, n), h('span', { class: 'muted small' }, label))); }

  // ── 기능별 작업 ───────────────────────────
  function renderUnit() {
    var id = (new URLSearchParams(location.search).get('k') || 'K01').toUpperCase();
    var idx = P.units.map(function (u) { return u.id; }).indexOf(id);
    if (idx < 0) { main.appendChild(h('div', { class: 'note warn' }, id + ' 작업을 찾지 못했습니다.')); return; }
    var u = P.units[idx];
    document.title = u.id + ' ' + u.name + ' — 구현 계획';

    main.appendChild(h('nav', { class: 'chips', 'aria-label': '작업 고르기' }, P.units.map(function (x) {
      var a = h('a', { class: 'chip' + (x.id === id ? ' on' : ''), href: 'unit.html?k=' + x.id, title: x.name }, x.id);
      if (x.id === id) a.setAttribute('aria-current', 'page');
      return a;
    })));

    main.appendChild(h('div', null,
      h('h1', null, u.id + ' ' + u.name),
      h('div', { class: 'meta' },
        state(u.now && u.now.state),
        h('span', null, h('span', { class: 'k' }, '단계'), h('a', { href: 'index.html#' + u.phase }, u.phase)),
        h('span', null, h('span', { class: 'k' }, '크기'), u.size || '미정'),
        (u.depends || []).length ? h('span', null, h('span', { class: 'k' }, '먼저 끝나야 하는 작업'),
          h('span', { class: 'chips', style: 'display:inline-flex' }, u.depends.map(function (d) { return ulink(d); }))) : null)));

    if (u.risk) main.appendChild(h('div', { class: 'note warn' }, h('b', null, '가장 큰 위험  '), u.risk));

    // 화면 연동
    var br = h('div', { class: 'bridge' },
      h('div', { class: 'h' }, '목업 화면의 이 부분이'), h('div', { class: 'h' }), h('div', { class: 'h' }, '움직이려면 이 작업에서 필요한 것'));
    (u.screenLink || []).forEach(function (s) {
      br.appendChild(h('div', { class: 'scr' }, slink(s.screen), h('div', null, s.part)));
      br.appendChild(h('div', { class: 'arrow', 'aria-hidden': 'true' }, '◀'));
      br.appendChild(h('div', { class: 'job' }, s.needs));
    });
    main.appendChild(h('section', { class: 'panel flush' },
      h('div', { class: 'panel-head', style: 'padding:16px 18px 0' }, h('h2', null, '목업 화면과 이어지는 곳'),
        h('span', { class: 'chips' }, (u.screens || []).map(function (f) { return h('a', { class: 'btn small', href: '../' + f }, SCREEN[f] + ' 화면 열기'); }))), br));

    main.appendChild(h('div', { class: 'grid cols-2' },
      panel('요구사항 원문', h('span', { class: 'small muted' }, '요구사항 v1.3'),
        (u.req || []).map(function (r) { return h('div', { class: 'quote' }, h('b', null, r.id), r.text); })),
      panel('지금 상태', state(u.now && u.now.state),
        h('ul', { class: 'facts' }, ((u.now && u.now.facts) || []).map(function (f) { return h('li', null, f); })))));

    main.appendChild(panel('할 일', h('span', { class: 'small muted' }, '오른쪽은 이 할 일을 제안한 안'),
      h('div', null, (u.steps || []).map(function (s, i) {
        return h('div', { class: 'todo' }, h('span', { class: 'n' }, i + 1), h('span', null, s['do']), whos(s.who, true),
          s.where ? h('span', { class: 'where' }, '고칠 곳  ' + s.where) : null);
      }))));

    if ((u.split || []).length) {
      var tb = h('tbody');
      u.split.forEach(function (s) {
        tb.appendChild(h('tr', null, h('th', { scope: 'row' }, s.topic),
          h('td', null, s.sol), h('td', null, s.astra), h('td', null, s.opus),
          h('td', { class: 'pick' }, h('b', null, s.merged), s.why ? h('div', { class: 'small muted' }, s.why) : null)));
      });
      main.appendChild(h('section', { class: 'panel flush' },
        h('div', { class: 'panel-head', style: 'padding:16px 18px 0' }, h('h2', null, '세 안이 갈린 곳')),
        h('table', { class: 'tbl cmp' }, h('thead', null, h('tr', null,
          h('th', null, '주제'), h('th', null, whos(['sol'])), h('th', null, whos(['astra'])), h('th', null, whos(['opus'])), h('th', null, '합친 안'))), tb)));
    } else {
      main.appendChild(panel('세 안이 갈린 곳', null, h('p', { class: 'muted' }, '이 작업에서는 세 안의 방향이 같았습니다.')));
    }

    main.appendChild(h('div', { class: 'grid cols-2' },
      panel('사용자가 정할 것', h('a', { class: 'small', href: 'decisions.html' }, '정할 것 모두 보기'),
        (u.decide || []).length ? h('ul', { class: 'facts' }, u.decide.map(function (d) { return h('li', null, d); }))
          : h('p', { class: 'muted' }, '이 작업에는 따로 정할 것이 없습니다.')),
      panel('끝났다고 확인하는 방법', h('span', { class: 'small muted' }, '실제 도구와 실제 자료로'),
        h('ul', { class: 'facts' }, (u.verify || []).map(function (v) { return h('li', null, v); })))));

    var prev = P.units[idx - 1], next = P.units[idx + 1];
    main.appendChild(h('div', { class: 'pager' },
      prev ? h('a', { class: 'btn', href: 'unit.html?k=' + prev.id }, '앞  ' + prev.id + ' ' + prev.name) : h('span'),
      next ? h('a', { class: 'btn', href: 'unit.html?k=' + next.id }, '다음  ' + next.id + ' ' + next.name) : h('span')));
  }

  // ── 정할 것 ───────────────────────────────
  function renderDecide() {
    main.appendChild(h('div', null,
      h('h1', null, '사용자가 정할 것과 아직 확신이 낮은 곳'),
      h('p', { class: 'lede' }, '정할 것은 답이 오기 전까지 해당 작업을 시작하지 않습니다. 확신이 낮은 곳은 첫 단계에서 실제 도구로 확인한 뒤 계획을 고칩니다.')));
    main.appendChild(panel('정할 것', null, h('div', { class: 'stack' }, (P.decisions || []).map(function (d) {
      return h('div', { id: d.id, style: 'padding-bottom:12px;border-bottom:1px solid var(--line)' },
        h('div', { class: 'spread' }, h('h3', null, d.id + '  ' + d.q),
          h('span', { class: 'chips' }, (d.units || []).map(function (k) { return ulink(k); }))),
        h('ul', { class: 'facts' }, (d.options || []).map(function (o) { return h('li', null, o); })),
        d.suggest ? h('p', { class: 'small', style: 'margin-top:6px' }, h('b', null, '세 안의 권고  '), d.suggest) : null);
    }))));
    var tb = h('tbody');
    (P.unsure || []).forEach(function (x) {
      tb.appendChild(h('tr', null, h('td', null, x.topic), h('td', { class: 'tight' }, whos(x.who, true)), h('td', null, x.check),
        h('td', null, h('span', { class: 'chips' }, (x.units || []).map(function (k) { return ulink(k); })))));
    });
    main.appendChild(h('section', { class: 'panel flush' },
      h('div', { class: 'panel-head', style: 'padding:16px 18px 0' }, h('h2', null, '확신이 낮은 곳'),
        h('span', { class: 'small muted' }, '표시된 안이 스스로 확신이 낮다고 적은 곳')),
      h('table', { class: 'tbl' }, h('thead', null, h('tr', null,
        ['무엇이', '누가 적었나', '어떻게 확인하나', '걸린 작업'].map(function (t) { return h('th', null, t); }))), tb)));
  }
})();
