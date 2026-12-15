/**
 * Reading groups (docs/groups.md; the site's side: worker/routes/groups.js).
 *
 *   doc `groups`        the member's groups, a group (Today, People,
 *                       Settings), starting one, and joining by an invite
 *                       link; on the website also at /?g={code}, the
 *                       address an invite link has
 *   command `groups`    opens it
 *   verse action `groups.share`
 *                       a verse, with a thought, to one of the member's groups
 *
 * This step has private groups, joined by an invite link. The site decides
 * who takes part (`groups.enabled`); the page is there while the site has
 * groups open at all, so an invite link always has somewhere to land.
 */
import { checkPlan, PER_DAY, planDay } from '../../core/groupplan.js';
import { localDate, parseChapterKey, PLANS } from '../../core/plans.js';
import { avatar } from '../../shell/avatar.js';
import { fill, h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L, when as dates } from '../../shell/i18n.js';
import { openMenu } from '../../shell/menu.js';
import { providerLinks } from '../../shell/signin.js';

/** Languages a group says it reads in, by their own names. */
const LANGS = Object.freeze([['ctd', 'Zolai'], ['en', 'English'], ['my', 'မြန်မာ'], ['nb', 'Norsk']]);
/** How long a new invite link works, in days. */
const INVITE_DAYS = 7;
/** How often an open group looks for new posts, while it is in front. */
const REFRESH_MS = 60 * 1000;
const INVITE_CODE = /^[A-Za-z0-9]{8,32}$/;

export default {
  id: 'groups',
  setup(ctx) {
    const { account, registry, shell, category } = ctx;
    if (!account) return;
    const groups = account.groups;
    let registered = false;
    /** The page while it is open. */
    let page = null;
    /** What the page shows: list, start, group (id, tab), join (code). */
    let view = { name: 'list' };
    /** The member's groups, as last fetched. */
    let mine = null;
    let canStart = false;
    /** A verse on its way to a group: { book, chapter, verse, to, translation, short, quote }. */
    let sharing = null;
    let ticker = null;

    const member = () => account.member;
    const may = () => Boolean(member()?.groups?.use || member()?.groups?.start);
    const today = () => localDate();
    const ref = (book, chapter, verse, to) => shell.workspace.refLabel(book, chapter, verse ?? null, to ?? null);

    // The website's /?g={code}: the invite, at once.
    const code = !account.app ? new URLSearchParams(window.location.search).get('g') : null;
    const invited = code && INVITE_CODE.test(code) ? code : null;
    if (invited) view = { name: 'join', code: invited };

    function register() {
      if (registered || !account.available || account.groupsOpen === 'off') return;
      registered = true;
      registry.doc({
        id: 'groups',
        title: L('doc.groups'),
        icon: 'people',
        mount(el) {
          page = el;
          load();
          const off = account.onChange(() => load());
          return () => { off(); stopTicker(); page = null; };
        },
      });
      registry.command({ id: 'groups', title: L('doc.groups'), icon: 'people', ribbon: true, opens: 'groups', run: () => { view = { name: 'list' }; shell.openDoc('groups'); } });
      registry.verseAction({
        id: 'groups.share',
        title: L('gr.shareVerse'),
        icon: 'people',
        when: () => may(),
        run: (here) => share(here),
      });
      shell.refreshCommands();
      // Back from signing in (?doc=groups), or an invite: the page, at once.
      const back = !account.app && new URLSearchParams(window.location.search).get('doc') === 'groups';
      if (invited || back) shell.whenReady(() => shell.openDoc('groups'));
    }
    account.onChange(register);
    register();

    // ------------------------------------------------------------ fetching

    async function load() {
      if (!page) return;
      if (!member()) { paint(); return; }
      if (view.name === 'list' || view.name === 'start' || !mine) {
        try {
          const got = await groups.mine();
          mine = got.groups;
          canStart = got.start;
        } catch (err) {
          if (err.code !== 'unavailable' || !page) throw err;
          mine = [];
        }
      }
      paint();
    }

    function open(next) {
      view = next;
      stopTicker();
      page?.scrollTo?.({ top: 0 });
      load();
    }

    function stopTicker() {
      clearInterval(ticker);
      ticker = null;
    }

    async function attempt(fn, done) {
      try {
        const out = await fn();
        done?.(out);
        return out;
      } catch (err) {
        shell.notify(err.message, 'error');
        return null;
      }
    }

    // ------------------------------------------------------------ the page

    function paint() {
      if (!page) return;
      const signedIn = member();
      let content;
      if (!signedIn) content = signIn();
      else if (view.name === 'join') content = joinView(view.code);
      else if (!may()) content = h('p', { class: 'gr-lead' }, L('gr.notOpen'));
      else if (view.name === 'start') content = startView();
      else if (view.name === 'group') content = groupView(view.id);
      else content = listView();
      fill(page, h('section', { class: 'doc groups' }, content));
    }

    function signIn() {
      const back = view.name === 'join' ? `/?g=${view.code}` : '/?doc=groups';
      return h('div', { class: 'gr-signin signin-card' },
        h('h1', {}, L('doc.groups')),
        h('p', {}, view.name === 'join' ? L('gr.signInToJoin') : L('gr.signIn')),
        providerLinks(account, { back, L }));
    }

    // ---- the member's groups

    function listView() {
      const list = mine ?? [];
      return h('div', { class: 'gr-list' },
        h('header', { class: 'gr-top' },
          h('h1', {}, L('doc.groups')),
          canStart ? h('button', { type: 'button', class: 'btn primary', onclick: () => open({ name: 'start' }) }, icon('plus'), L('gr.start')) : null),
        sharing ? h('div', { class: 'gr-sharing' }, icon('quote'),
          h('span', {}, L('gr.chooseFor', { ref: ref(sharing.book, sharing.chapter, sharing.verse, sharing.to) })),
          h('button', { type: 'button', class: 'btn small', onclick: () => { sharing = null; paint(); } }, L('cmd.cancel'))) : null,
        list.length
          ? h('ul', { class: 'gr-cards' }, list.map((g) => h('li', {}, h('button', {
            type: 'button', class: 'gr-card', dataset: { group: g.id },
            onclick: () => open({ name: 'group', id: g.id, tab: 'today' }),
          },
            h('span', { class: 'gr-mark', 'aria-hidden': 'true' }, initial(g.name)),
            h('span', { class: 'gr-card-text' },
              h('span', { class: 'gr-card-name' }, h('b', {}, g.name), g.status === 'paused' ? tag(L('gr.paused'), 'wait') : null),
              h('small', {}, planLine(g.plan)),
              h('small', { class: 'gr-faint' }, L('gr.nPeople', { n: g.people }), ' · ', L(`gr.role.${g.role}`))),
            icon('chev')))))
          : h('div', { class: 'gr-empty' }, h('p', {}, L('gr.none')), h('p', { class: 'gr-faint' }, canStart ? L('gr.noneStart') : L('gr.noneAsk'))));
    }

    function initial(name) {
      return String(name).trim().slice(0, 1).toLocaleUpperCase() || '·';
    }

    function tag(text, kind) {
      return h('span', { class: `gr-tag is-${kind}` }, text);
    }

    /** A plan in a line: today's passage and how far along. */
    function planLine(plan) {
      if (!plan) return L('gr.noPlan');
      const at = planDay(plan, category, today());
      if (at.before) return L('gr.startsOn', { date: dates.date(`${plan.start}T12:00:00`) });
      if (at.finished) return L('gr.planDone');
      if (at.rest) return L('gr.restDay');
      return `${passage(at.keys)} · ${L('gr.dayOf', { day: at.day, days: at.days })}`;
    }

    /** Chapters as the reader says them: "Psalm 23", "Ruth 1–2". */
    function passage(keys) {
      const parts = keys.map(parseChapterKey).filter(Boolean);
      if (!parts.length) return '';
      const first = parts[0];
      const last = parts.at(-1);
      const name = shell.workspace.bookName(first.book);
      if (parts.length === 1) return `${name} ${first.chapter}`;
      if (first.book === last.book) return `${name} ${first.chapter}–${last.chapter}`;
      return `${name} ${first.chapter} – ${shell.workspace.bookName(last.book)} ${last.chapter}`;
    }

    // ---- starting a group

    function startView() {
      const name = h('input', { type: 'text', maxlength: 60, required: true, placeholder: L('gr.namePh') });
      const about = h('textarea', { rows: 3, maxlength: 500, placeholder: L('gr.aboutPh') });
      const lang = langSelect(null);
      const plan = planEditor(null);
      const result = h('p', { class: 'gr-result', role: 'alert' });
      const create = h('button', { type: 'submit', class: 'btn primary' }, L('gr.create'));
      const form = h('form', { class: 'gr-form', novalidate: true },
        back(() => open({ name: 'list' })),
        h('h1', {}, L('gr.start')),
        h('p', { class: 'gr-lead' }, L('gr.startLead')),
        field(L('gr.name'), name),
        field(L('gr.about'), about, L('gr.optional')),
        field(L('gr.lang'), lang),
        h('div', { class: 'gr-private' }, icon('people'), h('span', {}, L('gr.privateNote'))),
        h('h2', {}, L('gr.plan')),
        plan.el,
        h('div', { class: 'gr-actions' }, create),
        result);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        result.textContent = '';
        if (!name.value.trim()) { result.textContent = L('gr.nameFirst'); name.focus(); return; }
        const chosen = plan.value();
        if (chosen.error) { result.textContent = chosen.error; return; }
        create.disabled = true;
        const made = await attempt(() => groups.start({
          name: name.value, ...(about.value.trim() ? { about: about.value } : {}), ...(lang.value ? { lang: lang.value } : {}),
          ...(chosen.plan ? { plan: chosen.plan } : {}),
        }));
        create.disabled = false;
        if (made) open({ name: 'group', id: made.id, tab: 'people' });
      });
      requestAnimationFrame(() => name.focus({ preventScroll: true }));
      return form;
    }

    function back(run) {
      return h('button', { type: 'button', class: 'gr-back', onclick: run }, icon('chev-back'), L('doc.groups'));
    }

    function field(label, control, note) {
      return h('label', { class: 'gr-field' }, h('span', {}, label, note ? h('small', {}, ` · ${note}`) : null), control);
    }

    function langSelect(value) {
      return h('select', {}, h('option', { value: '' }, L('gr.langAny')),
        LANGS.map(([code, name]) => h('option', { value: code, selected: value === code }, name)));
    }

    /**
     * The plan, chosen: none, one of the app's plans, or one of the group's
     * own (books, how much a day, rest days), and the day it starts.
     * `value()` gives { plan } (null for none) or { error }.
     */
    function planEditor(current) {
      let kind = current?.kind ?? 'ready';
      const start = h('input', { type: 'date', value: current?.start ?? today(), required: true });
      const ready = h('select', {}, PLANS.map((p) => h('option', { value: p.id, selected: current?.id === p.id }, L(`plan.${p.id}`))));
      let books = current?.kind === 'own' ? [...current.books] : [];
      let perDay = current?.kind === 'own' ? current.perDay : 1;
      let rest = new Set(current?.kind === 'own' ? current.rest : [0]);
      const bookList = h('div', { class: 'gr-books' });
      const adder = h('select', { 'aria-label': L('gr.addBook') });
      const perRow = h('div', { class: 'gr-seg', role: 'group', 'aria-label': L('gr.perDay') });
      const days = h('div', { class: 'gr-days', role: 'group', 'aria-label': L('gr.readingDays') });
      const sum = h('p', { class: 'gr-faint' });
      const own = h('div', { class: 'gr-own' },
        field(L('gr.books'), h('div', {}, bookList, adder)),
        h('div', { class: 'gr-field' }, h('span', {}, L('gr.perDay')), perRow),
        h('div', { class: 'gr-field' }, h('span', {}, L('gr.readingDays')), days, h('small', { class: 'gr-faint' }, L('gr.restNote'))),
        sum);
      const readyRow = field(L('gr.readyPlan'), ready);
      const kinds = h('div', { class: 'gr-seg gr-kinds', role: 'radiogroup', 'aria-label': L('gr.plan') });
      const box = h('div', { class: 'gr-plan' }, kinds, readyRow, own, field(L('gr.startOn'), start));

      function drawOwn() {
        fill(bookList, books.map((id) => h('span', { class: 'gr-chip' }, shell.workspace.bookName(id),
          h('button', { type: 'button', 'aria-label': L('gr.removeBook', { book: shell.workspace.bookName(id) }), onclick: () => { books = books.filter((b) => b !== id); drawOwn(); } }, icon('x')))));
        fill(adder, h('option', { value: '' }, L('gr.addBook')),
          category.books.filter((b) => !books.includes(b.id)).map((b) => h('option', { value: b.id }, shell.workspace.bookName(b.id))));
        fill(perRow, PER_DAY.map((n) => h('button', {
          type: 'button', 'aria-pressed': String(perDay === n), onclick: () => { perDay = n; drawOwn(); },
        }, n === 0.5 ? L('gr.halfChapter') : L('gr.nChapters', { n }))));
        // Monday first, as most calendars here run.
        fill(days, [1, 2, 3, 4, 5, 6, 0].map((d) => h('button', {
          type: 'button', 'aria-pressed': String(!rest.has(d)),
          title: dates.weekday(Date.UTC(2026, 10, 1 + d)),
          onclick: () => { if (rest.has(d)) rest.delete(d); else if (rest.size < 5) rest.add(d); drawOwn(); },
        }, dates.weekday(Date.UTC(2026, 10, 1 + d)).slice(0, 2))));
        const plan = { kind: 'own', books, perDay, rest: [...rest], start: start.value };
        if (books.length && !checkPlan(plan)) {
          const at = planDay(plan, category, start.value);
          const chapters = books.reduce((n, id) => n + (category.books.find((b) => b.id === id)?.chapters ?? 0), 0);
          sum.textContent = L('gr.ownSum', { chapters, days: at.days });
        } else sum.textContent = '';
      }
      adder.addEventListener('change', () => { if (adder.value) { books.push(Number(adder.value)); drawOwn(); } });
      start.addEventListener('change', drawOwn);

      function drawKinds() {
        fill(kinds, ['none', 'ready', 'own'].map((k) => h('button', {
          type: 'button', role: 'radio', 'aria-checked': String(kind === k), onclick: () => { kind = k; drawKinds(); },
        }, L(`gr.planKind.${k}`))));
        readyRow.hidden = kind !== 'ready';
        own.hidden = kind !== 'own';
        start.closest('.gr-field').hidden = kind === 'none';
      }
      drawOwn();
      drawKinds();
      if (!current && !category.books.length) kind = 'none';

      return {
        el: box,
        value() {
          if (kind === 'none') return { plan: null };
          const plan = kind === 'ready' ? { kind: 'ready', id: ready.value, start: start.value } : { kind: 'own', books, perDay, rest: [...rest], start: start.value };
          if (kind === 'own' && !books.length) return { error: L('gr.booksFirst') };
          const wrong = checkPlan(plan);
          return wrong ? { error: wrong } : { plan };
        },
      };
    }

    // ---- joining by an invite link

    function joinView(code) {
      const box = h('div', { class: 'gr-join' }, h('p', { class: 'gr-faint' }, L('gr.loading')));
      groups.invited(code).then(({ group }) => {
        if (!page) return;
        const join = h('button', { type: 'button', class: 'btn primary' }, L('gr.join'));
        join.addEventListener('click', async () => {
          join.disabled = true;
          const done = await attempt(() => groups.join(code));
          join.disabled = false;
          if (!done) return;
          await account.refresh();
          if (!account.app) history.replaceState(null, '', '/');
          open({ name: 'group', id: done.id, tab: 'today' });
        });
        fill(box,
          h('span', { class: 'gr-mark is-big', 'aria-hidden': 'true' }, initial(group.name)),
          h('h1', {}, group.name),
          h('p', { class: 'gr-faint' }, [L('gr.nPeople', { n: group.people }), group.leader ? L('gr.ledBy', { name: group.leader }) : null].filter(Boolean).join(' · ')),
          group.about ? h('p', { class: 'gr-about' }, group.about) : null,
          group.member
            ? h('button', { type: 'button', class: 'btn primary', onclick: () => open({ name: 'group', id: group.id, tab: 'today' }) }, L('gr.openGroup'))
            : join,
          h('p', { class: 'gr-faint' }, L('gr.joinNote')));
      }).catch((err) => {
        if (!page) return;
        fill(box, h('h1', {}, L('doc.groups')), h('p', { class: 'gr-lead' }, err.message),
          h('button', { type: 'button', class: 'btn', onclick: () => { if (!account.app) history.replaceState(null, '', '/'); open({ name: 'list' }); } }, L('gr.myGroups')));
      });
      return box;
    }

    // ---- a group

    function groupView(id) {
      const tab = view.tab ?? 'today';
      const box = h('div', { class: 'gr-group' }, h('p', { class: 'gr-faint' }, L('gr.loading')));
      const day = today();
      Promise.all([groups.get(id, day), tab === 'today' ? groups.posts(id) : null]).then(([shown, feed]) => {
        if (!page || view.name !== 'group' || view.id !== id) return;
        const { group, people } = shown;
        const leads = group.role === 'leader' || group.role === 'helper';
        const tabs = ['today', 'people', ...(leads ? ['settings'] : [])];
        fill(box,
          back(() => open({ name: 'list' })),
          h('header', { class: 'gr-head' },
            h('h1', {}, group.name),
            h('p', { class: 'gr-faint' }, L('gr.nPeople', { n: people.length }), ' · ', L(`gr.role.${group.role}`))),
          group.status === 'paused' ? h('p', { class: 'gr-paused' }, L('gr.pausedNote'), group.status_note ? ` ${group.status_note}` : '') : null,
          h('div', { class: 'gr-tabs', role: 'tablist' }, tabs.map((t) => h('button', {
            type: 'button', role: 'tab', 'aria-selected': String(t === tab), dataset: { tab: t },
            onclick: () => { view = { ...view, tab: t }; stopTicker(); paint(); },
          }, L(`gr.tab.${t}`), t === 'people' && group.reports && leads ? h('span', { class: 'gr-count' }, String(group.reports)) : null))),
          tab === 'today' ? todayTab(group, people, feed, day) : tab === 'people' ? peopleTab(group, people) : settingsTab(group));
        if (tab === 'today') {
          stopTicker();
          ticker = setInterval(() => {
            if (document.hidden || !page || page.querySelector('.gr-compose textarea:focus, .gr-reply textarea')) return;
            paint();
          }, REFRESH_MS);
        }
      }).catch((err) => {
        if (!page) return;
        fill(box, back(() => open({ name: 'list' })), h('p', { class: 'gr-lead' }, err.message));
      });
      return box;
    }

    function todayTab(group, people, feed, day) {
      const me = people.find((p) => p.id === member().id);
      const readers = people.filter((p) => p.read);
      const at = group.plan ? planDay(group.plan, category, day) : null;
      const card = h('div', { class: 'gr-day' });
      if (!at) {
        card.append(h('b', {}, L('gr.noPlan')), h('p', { class: 'gr-faint' }, group.role === 'member' ? L('gr.noPlanMember') : L('gr.noPlanLead')));
      } else if (at.before || at.finished || at.rest || !at.keys.length) {
        card.append(h('b', {}, planLine(group.plan)));
      } else {
        const first = parseChapterKey(at.keys[0]);
        const read = h('button', {
          type: 'button', class: `btn${me?.read ? ' is-on' : ''}`, 'aria-pressed': String(Boolean(me?.read)),
          onclick: async () => { if (await attempt(() => groups.read(group.id, day, !me?.read))) paint(); },
        }, icon('check'), me?.read ? L('gr.readIt') : L('gr.markRead'));
        card.append(
          h('span', { class: 'gr-label' }, L('gr.dayOf', { day: at.day, days: at.days })),
          h('b', { class: 'gr-passage' }, passage(at.keys)),
          h('div', { class: 'gr-day-foot' },
            h('span', { class: 'gr-readers' }, h('span', { class: 'gr-faces' }, readers.slice(0, 5).map((p) => avatar(p, 'acct-avatar tiny'))),
              L('gr.nRead', { n: readers.length, of: people.length })),
            h('span', { class: 'gr-day-acts' }, read,
              h('button', { type: 'button', class: 'btn primary', onclick: () => shell.openChapter(first.book, first.chapter) }, icon('book-open'), L('gr.read')))));
      }
      const reported = group.reports && group.role !== 'member'
        ? h('button', { type: 'button', class: 'gr-reported', onclick: () => { view = { ...view, tab: 'people' }; paint(); } }, icon('alert'), L('gr.nReported', { n: group.reports }))
        : null;
      return h('div', { class: 'gr-today' }, card, reported,
        compose(group, at && at.keys.length ? passage(at.keys) : null),
        h('div', { class: 'gr-feed' }, feed.posts.length ? feed.posts.map((p) => post(group, p)) : h('p', { class: 'gr-faint gr-quiet' }, L('gr.noPosts'))),
        feed.more ? more(group, feed) : null);
    }

    function more(group, feed) {
      const button = h('button', { type: 'button', class: 'btn gr-more' }, L('gr.older'));
      button.addEventListener('click', async () => {
        button.disabled = true;
        const next = await attempt(() => groups.posts(group.id, feed.posts.at(-1).id));
        if (!next) { button.disabled = false; return; }
        feed.posts.push(...next.posts);
        feed.more = next.more;
        const list = page.querySelector('.gr-feed');
        list?.append(...next.posts.map((p) => post(group, p)));
        if (next.more) button.disabled = false; else button.remove();
      });
      return button;
    }

    /** Writing to the group: on the day's passage, or on a verse brought from the reading. */
    function compose(group, passageName) {
      const text = h('textarea', { rows: 3, maxlength: 2000, placeholder: passageName ? L('gr.thoughtOn', { passage: passageName }) : L('gr.thought') });
      const send = h('button', { type: 'submit', class: 'btn primary' }, L('gr.share'));
      const verse = sharing;
      const form = h('form', { class: 'gr-compose' },
        verse ? h('div', { class: 'gr-quote is-draft' },
          h('span', { class: 'gr-quote-ref' }, `${ref(verse.book, verse.chapter, verse.verse, verse.to)}${verse.short ? ` · ${verse.short}` : ''}`),
          h('p', {}, verse.quote),
          h('button', { type: 'button', class: 'gr-x', 'aria-label': L('gr.dropVerse'), onclick: () => { sharing = null; paint(); } }, icon('x'))) : null,
        text, h('div', { class: 'gr-actions' }, send));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!text.value.trim()) { text.focus(); return; }
        send.disabled = true;
        const data = { body: text.value };
        if (verse) data.verse = { book: verse.book, chapter: verse.chapter, verse: verse.verse, ...(verse.to ? { to: verse.to } : {}), translation: verse.translation, quote: verse.quote };
        const done = await attempt(() => groups.write(group.id, data));
        send.disabled = false;
        if (!done) return;
        if (verse) sharing = null;
        paint();
      });
      if (verse) requestAnimationFrame(() => text.focus({ preventScroll: true }));
      return form;
    }

    function post(group, p, reply = false) {
      const leads = group.role !== 'member';
      const name = p.by?.name ?? L('gr.someone');
      const loveButton = h('button', {
        type: 'button', class: `gr-love${p.loved ? ' is-on' : ''}`, 'aria-pressed': String(p.loved),
        'aria-label': L('gr.love'), title: L('gr.love'),
        onclick: async () => { if (await attempt(() => groups.love(group.id, p.id, !p.loved))) paint(); },
      }, icon(p.loved ? 'star-fill' : 'star'), p.loves ? String(p.loves) : '');
      const menuButton = h('button', { type: 'button', class: 'gr-menu', 'aria-label': L('gr.postMenu'), title: L('gr.postMenu') }, icon('more'));
      menuButton.addEventListener('click', () => openMenu(menuButton, [
        ...(p.mine || leads ? [{ id: 'remove', title: L('gr.removePost'), icon: 'trash', run: () => removePost(group, p) }] : []),
        ...(!p.mine ? [{ id: 'report', title: L('gr.report'), icon: 'alert', run: () => reportPost(group, p) }] : []),
        ...(!p.mine && p.by ? [{ id: 'hide', title: L('gr.hide', { name }), icon: 'eye', run: () => hidePerson(p.by) }] : []),
      ]));
      const el = h('article', { class: `gr-post${reply ? ' is-reply' : ''}`, dataset: { post: p.id } },
        h('header', {},
          p.by ? avatar(p.by, 'acct-avatar small') : h('span', { class: 'acct-avatar small is-initial' }, '?'),
          h('span', { class: 'gr-who' }, h('b', {}, name), h('small', { class: 'gr-faint', title: dates.dateTime(p.created_at * 1000) }, dates.ago(p.created_at * 1000))),
          menuButton),
        p.quote ? h('button', {
          type: 'button', class: 'gr-quote', onclick: () => shell.workspace.openVerse(p.book, p.chapter, p.verse),
        }, h('span', { class: 'gr-quote-ref' }, ref(p.book, p.chapter, p.verse, p.verse_to)), h('span', { class: 'gr-quote-text' }, p.quote)) : null,
        h('p', { class: 'gr-body', dir: 'auto' }, p.body),
        h('footer', {}, loveButton, reply ? null : replyButton(group, p)));
      if (!reply) el.append(h('div', { class: 'gr-replies' }, (p.replies ?? []).map((r) => post(group, r, true))));
      return el;
    }

    function replyButton(group, p) {
      const button = h('button', { type: 'button', class: 'gr-reply-btn' }, icon('note'), p.replies?.length ? L('gr.nReplies', { n: p.replies.length }) : L('gr.reply'));
      button.addEventListener('click', () => {
        const art = button.closest('.gr-post');
        if (art.querySelector(':scope > .gr-reply')) { art.querySelector(':scope > .gr-reply textarea').focus(); return; }
        const text = h('textarea', { rows: 2, maxlength: 2000, placeholder: L('gr.replyTo', { name: p.by?.name ?? L('gr.someone') }) });
        const form = h('form', { class: 'gr-reply' }, text, h('div', { class: 'gr-actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => form.remove() }, L('cmd.cancel')),
          h('button', { type: 'submit', class: 'btn primary' }, L('gr.reply'))));
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (!text.value.trim()) return;
          if (await attempt(() => groups.write(group.id, { body: text.value, parent: p.id }))) paint();
        });
        art.append(form);
        text.focus();
      });
      return button;
    }

    async function removePost(group, p) {
      if (!await shell.confirm({ title: L('gr.removePostTitle'), body: p.mine ? L('gr.removeOwnBody') : L('gr.removeBody'), confirm: L('gr.removePost'), danger: true })) return;
      if (await attempt(() => groups.removePost(group.id, p.id))) paint();
    }

    async function reportPost(group, p) {
      const answer = await shell.form({
        title: L('gr.reportTitle'), lede: L('gr.reportLede'), confirm: L('gr.report'),
        fields: [{ id: 'reason', label: L('gr.reportWhy'), type: 'text', placeholder: L('gr.reportPh') }],
      });
      if (!answer) return;
      if (!answer.reason?.trim()) { shell.notify(L('gr.reportWhyFirst'), 'error'); return; }
      if (await attempt(() => groups.report(group.id, p.id, answer.reason.trim()))) shell.notify(L('gr.reported'));
    }

    async function hidePerson(person) {
      if (!await shell.confirm({ title: L('gr.hideTitle', { name: person.name }), body: L('gr.hideBody'), confirm: L('gr.hide', { name: person.name }) })) return;
      if (await attempt(() => groups.hide(person.id, true))) { shell.notify(L('gr.hidden', { name: person.name })); paint(); }
    }

    // ---- people

    function peopleTab(group, people) {
      const leads = group.role !== 'member';
      const box = h('div', { class: 'gr-people' });
      if (leads && group.reports) box.append(reportsBox(group));
      box.append(h('ul', { class: 'gr-rows' }, people.map((p) => personRow(group, p))));
      if (leads) box.append(inviteBox(group));
      const leave = h('button', { type: 'button', class: 'btn gr-leave' }, L('gr.leave'));
      leave.addEventListener('click', async () => {
        if (group.role === 'leader' && people.length > 1) { shell.notify(L('gr.handFirst'), 'error'); return; }
        if (!await shell.confirm({ title: L('gr.leaveTitle', { name: group.name }), body: group.role === 'leader' ? L('gr.leaveLastBody') : L('gr.leaveBody'), confirm: L('gr.leave'), danger: true })) return;
        if (await attempt(() => groups.leave(group.id))) { await account.refresh(); open({ name: 'list' }); }
      });
      box.append(leave);
      return box;
    }

    function personRow(group, p) {
      const self = p.id === member().id;
      const actions = [];
      if (!self && group.role === 'leader') {
        if (p.role === 'member') actions.push({ id: 'helper', title: L('gr.makeHelper'), icon: 'star', run: () => setRole(group, p, 'helper') });
        if (p.role === 'helper') actions.push({ id: 'member', title: L('gr.makeMember'), icon: 'user', run: () => setRole(group, p, 'member') });
        actions.push({ id: 'leader', title: L('gr.makeLeader'), icon: 'swap', run: () => setRole(group, p, 'leader') });
      }
      if (!self && p.role !== 'leader' && (group.role === 'leader' || (group.role === 'helper' && p.role === 'member'))) {
        actions.push({ id: 'remove', title: L('gr.removePerson'), icon: 'trash', run: () => removePerson(group, p) });
      }
      const button = actions.length ? h('button', { type: 'button', class: 'gr-menu', 'aria-label': L('gr.personMenu', { name: p.name }) }, icon('more')) : null;
      button?.addEventListener('click', () => openMenu(button, actions));
      return h('li', { class: 'gr-row', dataset: { person: p.id } },
        avatar(p, 'acct-avatar small'),
        h('span', { class: 'gr-who' },
          h('b', {}, self ? L('gr.you') : p.name, p.role !== 'member' ? tag(L(`gr.role.${p.role}`), p.role) : null),
          h('small', { class: 'gr-faint' }, p.read === true ? L('gr.readToday') : L('gr.joined', { when: dates.date(p.joined_at * 1000) }))),
        button);
    }

    async function setRole(group, p, role) {
      if (role === 'leader' && !await shell.confirm({ title: L('gr.handTitle', { name: p.name }), body: L('gr.handBody'), confirm: L('gr.makeLeader') })) return;
      if (await attempt(() => groups.setRole(group.id, p.id, role))) paint();
    }

    async function removePerson(group, p) {
      if (!await shell.confirm({ title: L('gr.removePersonTitle', { name: p.name }), body: L('gr.removePersonBody'), confirm: L('gr.removePerson'), danger: true })) return;
      if (await attempt(() => groups.remove(group.id, p.id))) paint();
    }

    function inviteBox(group) {
      const box = h('div', { class: 'gr-invite' }, h('h2', {}, L('gr.invite')));
      const link = group.invite && group.invite.until * 1000 > Date.now() ? `${inviteBase()}/?g=${group.invite.code}` : null;
      if (link) {
        box.append(
          h('div', { class: 'gr-link' }, icon('link'), h('code', {}, link),
            h('button', { type: 'button', class: 'btn small', onclick: async () => {
              try { await navigator.clipboard.writeText(link); shell.notify(L('gr.copied')); } catch (err) { shell.notify(err.message, 'error'); }
            } }, L('gr.copy'))),
          h('p', { class: 'gr-faint' }, L('gr.linkUntil', { date: dates.date(group.invite.until * 1000) })));
      } else box.append(h('p', { class: 'gr-faint' }, L('gr.noLink')));
      box.append(h('button', {
        type: 'button', class: 'btn', onclick: async () => {
          if (link && !await shell.confirm({ title: L('gr.newLinkTitle'), body: L('gr.newLinkBody'), confirm: L('gr.newLink') })) return;
          if (await attempt(() => groups.invite(group.id, INVITE_DAYS))) paint();
        },
      }, icon('link'), link ? L('gr.newLink') : L('gr.makeLink')),
      h('p', { class: 'gr-faint' }, L('gr.linkNote', { days: INVITE_DAYS })));
      return box;
    }

    /** Where an invite link points: the site this page is from, or the app's site. */
    function inviteBase() {
      return /^https?:$/.test(location.protocol) && !account.app ? location.origin : (ctx.config.publicUrl ?? '').replace(/\/$/, '');
    }

    function reportsBox(group) {
      const box = h('div', { class: 'gr-reports' }, h('h2', {}, L('gr.reportsTitle')), h('p', { class: 'gr-faint' }, L('gr.loading')));
      groups.reports(group.id).then(({ reports }) => {
        if (!page) return;
        fill(box, h('h2', {}, L('gr.reportsTitle')), reports.map((r) => h('div', { class: 'gr-report' },
          h('p', { class: 'gr-body' }, h('b', {}, r.writer ?? L('gr.someone')), ` · ${r.body}`),
          h('p', { class: 'gr-faint' }, L('gr.nReports', { n: r.reports }), ': ', r.reasons.join(' · ')),
          h('div', { class: 'gr-actions' },
            h('button', { type: 'button', class: 'btn', onclick: async () => { if (await attempt(() => groups.settle(group.id, r.post_id, 'keep'))) paint(); } }, L('gr.keep')),
            h('button', { type: 'button', class: 'btn danger', onclick: async () => { if (await attempt(() => groups.settle(group.id, r.post_id, 'remove'))) paint(); } }, L('gr.removePost'))))));
      }).catch((err) => fill(box, h('p', { class: 'gr-lead' }, err.message)));
      return box;
    }

    // ---- settings

    function settingsTab(group) {
      const name = h('input', { type: 'text', maxlength: 60, value: group.name });
      const about = h('textarea', { rows: 3, maxlength: 500 }, group.about ?? '');
      const lang = langSelect(group.lang);
      const plan = planEditor(group.plan);
      const result = h('p', { class: 'gr-result', role: 'alert' });
      const save = h('button', { type: 'submit', class: 'btn primary' }, L('gr.save'));
      const form = h('form', { class: 'gr-form', novalidate: true },
        field(L('gr.name'), name), field(L('gr.about'), about, L('gr.optional')), field(L('gr.lang'), lang),
        h('h2', {}, L('gr.plan')), plan.el,
        h('div', { class: 'gr-actions' }, save), result);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        result.textContent = '';
        const chosen = plan.value();
        if (chosen.error) { result.textContent = chosen.error; return; }
        save.disabled = true;
        const done = await attempt(() => groups.change(group.id, { name: name.value, about: about.value || null, lang: lang.value || null, plan: chosen.plan }));
        save.disabled = false;
        if (done) shell.notify(L('gr.saved'));
      });
      const box = h('div', { class: 'gr-settings' }, form);
      if (group.role === 'leader') {
        box.append(h('div', { class: 'gr-danger' }, h('h2', {}, L('gr.closeTitle')), h('p', { class: 'gr-faint' }, L('gr.closeNote')),
          h('button', { type: 'button', class: 'btn danger', onclick: async () => {
            if (!await shell.confirm({ title: L('gr.closeAsk', { name: group.name }), body: L('gr.closeNote'), confirm: L('gr.close'), danger: true })) return;
            if (await attempt(() => groups.close(group.id))) { await account.refresh(); open({ name: 'list' }); }
          } }, L('gr.close'))));
      }
      return box;
    }

    // ------------------------------------------------------------ a verse to a group

    /** The verse's words as the reading shows them, and the translation they are in. */
    function verseText(here) {
      const leaf = document.querySelector('.leaf[data-pane="0"]');
      const note = leaf?.querySelector('.note');
      const last = here.to ?? here.verse;
      const words = [];
      for (let v = here.verse; v <= last; v += 1) {
        const text = leaf?.querySelector(`.vblock[data-verse="${v}"] .vtext`)?.textContent?.trim();
        if (text) words.push(text);
      }
      return { quote: words.join(' ').slice(0, 1200), translation: leaf?.dataset.translation ?? null, short: note?.dataset.short ?? '' };
    }

    async function share(here) {
      const { quote, translation, short } = verseText(here);
      if (!quote || !translation) { shell.notify(L('gr.openVerseFirst'), 'error'); return; }
      sharing = { book: here.book, chapter: here.chapter, verse: here.verse, to: here.to ?? null, translation, short, quote };
      // Asked again: the member may have joined a group since the list was last drawn.
      const got = await attempt(() => groups.mine());
      if (!got) return;
      mine = got.groups;
      canStart = got.start;
      view = mine.length === 1 ? { name: 'group', id: mine[0].id, tab: 'today' } : { name: 'list' };
      stopTicker();
      shell.openDoc('groups');
      paint();
    }
  },
};
