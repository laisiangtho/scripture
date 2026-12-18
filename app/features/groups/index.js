/**
 * Reading groups, as a conversation (docs/groups.md; the site's side:
 * worker/routes/groups.js).
 *
 *   doc `groups`        the member's groups beside the open one, which is a
 *                       chat: today's reading at its top, messages, a box
 *                       to write in. Reading opens beside the chat (over it
 *                       on a narrow screen); the group's name opens its
 *                       info. On the website also at /?g={code}, the
 *                       address an invite link has.
 *   command `groups`    opens it
 *   verse action `groups.share`
 *                       a verse, its words quoted, into a group's box
 *
 * Drawn once, then in parts: a new message is added at the foot, the list
 * of groups and the top of the conversation are drawn again on their own, and
 * nothing else moves. While a group is open and the window in front, what
 * came since the last message is asked for every few seconds.
 */
import { checkPlan, checkReading, isoOf, planDay, readingDates } from '../../core/groupplan.js';
import { dayNumber, localDate, parseChapterKey, PLANS } from '../../core/plans.js';
import { avatar } from '../../shell/avatar.js';
import { wireResizer } from '../../shell/dragdrop.js';
import { fill, h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L, when as dates } from '../../shell/i18n.js';
import { openMenu } from '../../shell/menu.js';
import { providerLinks } from '../../shell/signin.js';
import { groupArt } from './art.js';
import { qrMatrix, qrSvg } from '../../core/qr.js';

/** How long a new invite link works, in days. */
const INVITE_DAYS = 7;
/** How often an open group asks for what came since, while in front. */
const POLL_MS = 8 * 1000;
/** How often the list of groups is asked for again. */
const LIST_MS = 30 * 1000;
/** Messages by one person this close together read as one run: the name once. */
const RUN_SECONDS = 5 * 60;
/** Below this width one part shows at a time: the list, the chat, or what is opened from it. */
const NARROW = 760;
/** The least the conversation keeps when the list and what is beside it are both wide. */
const CHAT_LEAST = 440;
/** How wide the list and what is beside the chat may be dragged. */
const LIST_WIDTH = Object.freeze({ min: 240, max: 440 });
const SIDE_WIDTH = Object.freeze({ min: 300, max: 600 });
const INVITE_CODE = /^[A-Za-z0-9]{8,32}$/;
const REACTIONS = Object.freeze([['love', '♥'], ['prayed', '🙏']]);

export default {
  id: 'groups',
  setup(ctx) {
    const { account, registry, shell, category, store, state } = ctx;
    if (!account) return;
    const api = account.groups;
    let registered = false;

    // ---- what is held while the page is open
    let page = null;
    /** The member's groups, newest conversation first. */
    let mine = [];
    let canStart = false;
    /** The open group: { id, group, people } as the site gave it. */
    let open = null;
    /** Its messages, oldest first, and whether older ones wait above. */
    let chat = { posts: [], more: false };
    /** What is beside the chat: null, 'read' or 'info'. */
    let side = null;
    /** A verse on its way into the box: { book, chapter, verse, to, translation, short, quote }. */
    let attached = null;
    /** The message the box answers. */
    let replyTo = null;
    /** A prayer request being written: { private, nameless }, as the group allows. */
    let asking = null;
    /** An invite being looked at: its code. */
    let invite = null;
    let poller = null;
    let lister = null;
    let narrow = false;
    /** Find a group is open where the conversation goes. */
    let finding = false;

    // ---- the parts drawn on their own
    const root = h('div', { class: 'grc' });
    const listEl = h('aside', { class: 'grc-list', 'aria-label': L('doc.groups') });
    const convEl = h('section', { class: 'grc-conv' });
    const sideEl = h('aside', { class: 'grc-side' });
    // The list and what is beside the chat are as wide as they were last left.
    const listGrip = grip('left', 'groupsListWidth', '--grc-list', LIST_WIDTH);
    const sideGrip = grip('right', 'groupsSideWidth', '--grc-side', SIDE_WIDTH);
    const parts = [listEl, listGrip, convEl, sideGrip, sideEl];
    root.append(...parts);
    let width = 0;
    const sized = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) return;
      width = entry.contentRect.width;
      const next = width < NARROW;
      if (next !== narrow) { narrow = next; if (open) drawConv(); if (side) drawSide(); }
      layout();
    });
    sized.observe(root);

    /** A handle on a part's edge, dragged to make it wider or narrower; kept in the settings. */
    function grip(edge, key, variable, range) {
      let live = 0;
      const handle = h('div', { class: 'resizer', role: 'separator', 'aria-orientation': 'vertical' });
      // Read as the drag starts (before the drag's own listener): the settings load after this page is set up.
      handle.addEventListener('pointerdown', () => { live = state.get()[key]; });
      wireResizer(handle, {
        side: edge, min: range.min, max: range.max,
        width: () => live,
        onMove: (px) => { live = px; root.style.setProperty(variable, `${px}px`); layout(); },
        onEnd: (px) => state.set({ [key]: px }),
      });
      return h('div', { class: `grc-grip is-${edge}` }, handle);
    }

    /** The widths the list and the side were last left at. */
    function widths() {
      const settings = state.get();
      root.style.setProperty('--grc-list', `${settings.groupsListWidth}px`);
      root.style.setProperty('--grc-side', `${settings.groupsSideWidth}px`);
    }

    const member = () => account.member;
    const may = () => Boolean(member()?.groups?.use || member()?.groups?.start);
    const today = () => localDate();
    const leads = () => open && open.group.role !== 'member';

    // The website's /?g={code}, and back from signing in (?doc=groups).
    const query = !account.app ? new URLSearchParams(window.location.search) : new URLSearchParams();
    if (INVITE_CODE.test(query.get('g') ?? '')) invite = query.get('g');
    /** An invite that came by email (/?gi=<token>), being looked at. */
    let linkInvite = /^[A-Za-z0-9_-]{24,64}$/.test(query.get('gi') ?? '') ? query.get('gi') : null;
    /** Groups that invited the member and wait for an answer. */
    let asked = [];
    /** A group to open when the page comes, and where in it: from a notification, or another feature. */
    let wanted = null;
    if (/^[1-9]\d{0,9}$/.test(query.get('group') ?? '')) {
      wanted = { id: Number(query.get('group')), post: Number(query.get('post')) || null, read: query.get('read') === '1' };
    }
    /** Opens a group, and in it a message or the day's reading. */
    ctx.provided.groups = {
      open(id, { post = null, read = false } = {}) {
        wanted = { id, post, read };
        shell.openDoc('groups');
        if (page) goWanted();
      },
      /** An invite link opened into the app (/g/{code}, shell.openLink): the group, to join or not. */
      takeInvite(code) {
        if (!INVITE_CODE.test(code)) return;
        invite = code;
        shell.openDoc('groups');
        if (page) start();
      },
      /** An emailed invite opened into the app (/gi/{token}). */
      takeLinkInvite(token) {
        if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return;
        linkInvite = token;
        shell.openDoc('groups');
        if (page) start();
      },
    };

    async function goWanted() {
      if (!wanted || !page || !member()) return;
      const { id, post, read } = wanted;
      wanted = null;
      if (!mine.some((g) => g.id === id)) await loadList();
      if (!mine.some((g) => g.id === id)) return;
      await openGroup(id, { quiet: true });
      if (read) openReading(today());
      if (post) requestAnimationFrame(() => jumpTo(post));
    }

    function register() {
      if (registered || !account.available || account.groupsOpen === 'off') return;
      registered = true;
      registry.doc({
        id: 'groups',
        title: L('doc.groups'),
        icon: 'gather',
        mount(el) {
          page = el;
          fill(el, h('section', { class: 'doc doc-full groups' }, root));
          widths();
          start();
          const off = account.onChange(() => start());
          const offWidths = state.subscribe(widths);
          return () => { off(); offWidths(); stop(); page = null; document.body.classList.remove('grc-in'); shell.phone?.head?.(null); };
        },
      });
      registry.command({
        id: 'groups', title: L('doc.groups'), icon: 'gather', ribbon: true, opens: 'groups',
        // A dot while messages wait in any of the member's groups.
        state: () => {
          const waiting = member()?.groups?.unread ?? 0;
          const invites = member()?.groups?.invites ?? 0;
          if (invites) return { dot: true, title: L('gr.nInvites', { n: invites }) };
          return waiting ? { dot: true, title: L('gr.nUnread', { n: waiting }) } : {};
        },
        run: () => shell.openDoc('groups'),
      });
      registry.verseAction({ id: 'groups.share', title: L('gr.shareVerse'), icon: 'gather', when: () => may(), run: (here) => share(here) });
      shell.refreshCommands();
      if (invite || linkInvite || wanted || query.get('doc') === 'groups') shell.whenReady(() => shell.openDoc('groups'));
    }
    account.onChange(register);
    register();

    async function attempt(fn) {
      try { return await fn(); } catch (err) { shell.notify(err.message, 'error'); return null; }
    }

    // ------------------------------------------------------------ the page as a whole

    async function start() {
      if (!page) return;
      stop();
      if (!member()) { fill(root, signIn()); return; }
      if (!root.contains(listEl)) fill(root, ...parts);
      if (invite) { showInvite(invite); return; }
      if (linkInvite) { showLinkInvite(linkInvite); return; }
      if (!may()) { fill(convEl, empty(L('gr.notOpen'))); drawList(); layout(); return; }
      await loadList();
      if (wanted) await goWanted();
      else if (open) await openGroup(open.id, { quiet: true });
      else layout();
      lister = setInterval(() => { if (!document.hidden) loadList(); }, LIST_MS);
    }

    function stop() {
      clearInterval(poller); poller = null;
      clearInterval(lister); lister = null;
    }

    /** Which parts show: all of them on a wide page, one at a time on a narrow one. */
    function layout() {
      root.classList.toggle('is-narrow', narrow);
      const settings = state.get();
      root.classList.toggle('is-tight', !narrow && Boolean(side) && width < settings.groupsListWidth + settings.groupsSideWidth + CHAT_LEAST);
      root.dataset.show = finding ? 'conv' : !open ? 'list' : side ? 'side' : 'conv';
      root.dataset.side = side ?? '';
      sideEl.hidden = !side;
      // One part at a time and in a group (or finding one): the phone's tab
      // bar steps aside for the composer, as in any messaging app (phone.css).
      document.body.classList.toggle('grc-in', Boolean(page) && narrow && root.dataset.show !== 'list');
      phoneHead();
    }

    /**
     * Writing, on a phone, as a messaging app has it: the box stays at the
     * foot, right on the keyboard (the page is fitted to what the keyboard
     * leaves: shell/phone.js), one line that grows with the words, with the
     * newest messages just above it and the day's reading put away for the
     * room. It ends when the box lets go of the keyboard (a moment later, so a
     * press that brought it back is not lost), not on a press of + or Send,
     * which keep it.
     */
    let writing = false;
    let letGo = 0;
    const toNewest = () => {
      const msgs = convEl.querySelector('.grc-msgs');
      if (msgs) requestAnimationFrame(() => { msgs.scrollTop = msgs.scrollHeight; });
    };
    function setWriting(on) {
      clearTimeout(letGo);
      if (writing === on) return;
      writing = on;
      convEl.classList.toggle('is-writing', on);
      phoneHead();
      const vv = window.visualViewport;
      if (on) {
        const input = convEl.querySelector('.grc-input');
        input?.focus({ preventScroll: true });
        toNewest();
        // The keyboard comes up after the box is taken: the newest stays in
        // sight as the room above the box shrinks.
        vv?.addEventListener('resize', toNewest);
      } else vv?.removeEventListener('resize', toNewest);
    }

    /** What the reading beside the chat is called, for the phone's bar. */
    let sideTitle = null;
    /** Groups whose conversation has been longer than the screen: their name stays in the bar. */
    const longChats = new Set();

    /**
     * What Back goes to, drawn under the part going while a finger takes it
     * back (shell/phone.js): the conversation under its info or reading, the
     * list under a conversation or Find.
     */
    function peekBack() {
      const top = root.dataset.show === 'side' ? sideEl : convEl;
      const to = root.dataset.show === 'side' ? 'conv' : 'list';
      const below = to === 'conv' ? convEl : listEl;
      return {
        top,
        below,
        start() {
          root.dataset.under = to;
          top.dataset.going = '';
          // A conversation drawn again from hidden starts at its newest, as it was left.
          const msgs = to === 'conv' ? convEl.querySelector('.grc-msgs') : null;
          if (msgs) msgs.scrollTop = msgs.scrollHeight;
        },
        stop() {
          delete root.dataset.under;
          delete top.dataset.going;
          for (const el of [top, below]) { el.style.transform = ''; el.style.boxShadow = ''; el.style.filter = ''; }
        },
      };
    }

    /** Out of the open group's conversation, back to the list (not closing the group: closeGroup). */
    function leaveConversation() { open = null; side = null; clearInterval(poller); drawList(); drawNoGroup(); }
    function stopFinding() { finding = false; drawList(); drawNoGroup(); }

    /**
     * On a phone the bar at the top is the shell's, the same as every
     * page's (shell/phone.js `head`): this says what it holds for the part
     * on show. The parts' own heads are the desktop's.
     */
    function phoneHead() {
      if (!shell.phone?.head) return;
      if (!page || !shell.phone.on || !narrow) { shell.phone.head(null); return; }
      const show = root.dataset.show;
      const find = (selector) => root.querySelector(selector);
      if (finding) {
        shell.phone.head({ title: L('gr.find'), back: stopFinding, peek: peekBack, scroller: find('.grc-find') });
      } else if (show === 'list') {
        shell.phone.head({
          title: L('doc.groups'), count: mine.length ? String(mine.length) : '', scroller: find('.grc-rows'),
          trail: [
            { icon: 'search', label: L('gr.codeOrFind'), run: () => findGroups() },
            ...(canStart ? [{ icon: 'plus', label: L('gr.newGroup'), run: () => newGroup() }] : []),
          ],
        });
      } else if (show === 'side' && side === 'info' && open) {
        shell.phone.head({ title: open.group.name, back: () => toggleSide('info'), peek: peekBack, scroller: find('.grc-info') });
      } else if (show === 'side' && open) {
        shell.phone.head({ title: sideTitle?.title ?? L('gr.read'), sub: sideTitle?.sub ?? '', back: () => toggleSide(side), peek: peekBack, scroller: find('.grc-passage') });
      } else if (open) {
        const g = open.group;
        // A conversation opens at its newest: once it is longer than the
        // screen, its name is in the bar from the start (and stays there).
        const msgs = find('.grc-msgs');
        if (msgs && msgs.scrollHeight > msgs.clientHeight + 4) longChats.add(g.id);
        shell.phone.head({
          title: g.name, sub: `${L('gr.nPeople', { n: open.people.length })} · ${todayLine() ?? L(`gr.role.${g.role}`)}`,
          small: longChats.has(g.id) || writing, back: leaveConversation, peek: peekBack,
          trail: [{ icon: 'info', label: L('gr.info'), run: () => toggleSide('info') }],
        });
      } else {
        shell.phone.head({ title: L('doc.groups'), count: mine.length ? String(mine.length) : '', scroller: find('.grc-today') });
      }
    }

    function signIn() {
      const back = invite ? `/?g=${invite}` : linkInvite ? `/?gi=${linkInvite}` : '/?doc=groups';
      return h('div', { class: 'gr-signin signin-card' },
        h('h1', {}, L('doc.groups')),
        h('p', {}, invite || linkInvite ? L('gr.signInToJoin') : L('gr.signIn')),
        // An emailed invite lets someone new in even while sign-ups are closed.
        providerLinks(account, { back, L, groupInvite: linkInvite }));
    }

    function empty(text) {
      return h('div', { class: 'grc-empty' }, h('p', {}, text));
    }

    // ------------------------------------------------------------ the list of groups

    async function loadList() {
      const got = await attempt(() => api.mine(today()));
      if (!got) return;
      mine = got.groups;
      canStart = got.start;
      asked = (member()?.groups?.invites ?? 0) > 0 || asked.length ? ((await attempt(() => api.myInvites()))?.invites ?? asked) : [];
      noteInvites();
      noteUnread();
      drawList();
      if (!open && !finding) drawNoGroup();
    }

    function drawList() {
      const head = h('header', { class: 'grc-bar grc-list-head' },
        h('h1', { class: 'grc-bar-title' }, L('doc.groups')),
        mine.length ? h('span', { class: 'grc-bar-n' }, String(mine.length)) : null,
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'grc-tool', 'aria-label': L('gr.codeOrFind'), title: L('gr.codeOrFind'), 'aria-pressed': String(finding), onclick: () => findGroups() }, icon('search')),
        canStart ? h('button', { type: 'button', class: 'grc-tool', 'aria-label': L('gr.newGroup'), title: L('gr.newGroup'), onclick: () => newGroup() }, icon('plus')) : null);
      const rows = mine.map((g) => {
        const at = g.plan ? planDay(g.plan, category, today()) : null;
        const reading = at && !at.rest && !at.before && at.keys.length ? passageOf(at) : null;
        return h('button', {
          type: 'button', class: `grc-row${open?.id === g.id ? ' is-open' : ''}`, dataset: { group: g.id },
          onclick: () => openGroup(g.id),
        },
          mark(g.name),
          h('span', { class: 'grc-row-text' },
            h('span', { class: 'grc-row-top' }, h('b', {}, g.name), g.last ? h('small', {}, shortTime(g.last.at)) : null),
            h('span', { class: 'grc-row-last' }, g.last ? `${g.last.mine ? L('gr.you') : g.last.name ?? L('gr.someone')}: ${g.last.body}` : L('gr.noMessages')),
            reading ? h('span', { class: `grc-chip${g.read ? ' is-read' : ''}`, title: g.read ? L('gr.readIt') : '' }, icon(g.read ? 'check' : 'book'), L('gr.todayIs', { passage: reading })) : null,
            g.asking ? h('span', { class: 'grc-chip is-asking' }, icon('people'), L('gr.nAsking', { n: g.asking })) : null),
          g.unread ? h('span', { class: 'grc-unread' }, g.unread > 99 ? '99+' : String(g.unread)) : null);
      });
      const invites = asked.length ? h('div', { class: 'grc-asked' }, asked.map((i) => askedCard(i))) : null;
      fill(listEl, head, invites, mine.length ? h('div', { class: 'grc-rows' }, rows)
        : h('div', { class: 'grc-none' }, h('p', {}, L('gr.none')), h('p', { class: 'gr-faint' }, canStart ? L('gr.noneStart') : L('gr.noneAsk')),
          h('button', { type: 'button', class: 'btn small', onclick: () => findGroups() }, icon('search'), L('gr.codeOrFind'))));
    }

    /** A group that invited the member: who asks, Join or No thanks. */
    function askedCard(i, { big = false } = {}) {
      const join = h('button', { type: 'button', class: 'btn small primary' }, L('gr.join'));
      const no = h('button', { type: 'button', class: 'btn small' }, L('gr.noThanks'));
      const answer = async (yes) => {
        join.disabled = no.disabled = true;
        const done = await attempt(() => api.answerInvite(i.id, yes));
        join.disabled = no.disabled = false;
        if (!done) return;
        asked = asked.filter((x) => x.id !== i.id);
        await account.refresh();
        await loadList();
        if (yes && done.id) openGroup(done.id);
      };
      join.addEventListener('click', () => answer(true));
      no.addEventListener('click', () => answer(false));
      return h('div', { class: `grc-asked-card${big ? ' is-big' : ''}`, dataset: { invite: i.id } },
        mark(i.group.name),
        h('span', { class: 'grc-asked-text' },
          h('b', {}, i.group.name),
          h('small', {}, i.by ? L('gr.invitesYou', { name: i.by.name }) : L('gr.invitedYou')),
          big && i.group.about ? h('span', { class: 'gr-about' }, i.group.about) : null,
          h('span', { class: 'grc-asked-acts' }, join, no)));
    }

    // ------------------------------------------------------------ Find a group

    /**
     * Groups anyone may join, or ask to: listed by the site's team. Drawn
     * where the conversation goes; a group joined opens.
     */
    function findGroups(q = '') {
      finding = true;
      open = null; side = null;
      clearInterval(poller);
      const search = h('input', { type: 'search', class: 'grc-find-q', value: q, placeholder: L('gr.findPh'), 'aria-label': L('gr.findPh') });
      const results = h('div', { class: 'grc-find-cards', 'aria-live': 'polite' });
      const head = h('header', { class: 'grc-bar' },
        narrow ? h('button', { type: 'button', class: 'grc-tool is-back', 'aria-label': L('doc.groups'), onclick: stopFinding }, icon('chev-back')) : null,
        h('b', { class: 'grc-bar-title' }, L('gr.find')),
        h('span', { class: 'spacer' }),
        narrow ? null : h('button', { type: 'button', class: 'grc-tool', 'aria-label': L('cmd.close'), title: L('cmd.close'), onclick: () => { finding = false; drawList(); drawNoGroup(); } }, icon('x')));
      fill(convEl, head, h('div', { class: 'grc-find' },
        h('div', { class: 'grc-find-head' }, h('h2', {}, L('gr.findTitle')), h('p', {}, L('gr.findLede')),
          h('label', { class: 'field-inline' }, icon('search'), search),
          codeForm()),
        results));
      drawList();
      layout();
      let timer = 0;
      const load = async () => {
        const got = await api.find(search.value.trim()).catch((err) => { fill(results, empty(err.message)); return null; });
        if (!got) return;
        fill(results, got.groups.length ? got.groups.map(foundCard) : h('div', { class: 'grc-find-none' }, h('p', {}, search.value.trim() ? L('gr.findNone') : L('gr.findEmpty'))));
      };
      search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
      load();
      if (!narrow) requestAnimationFrame(() => search.focus());
    }

    function foundCard(g) {
      const at = g.plan ? planDay(g.plan, category, today()) : null;
      const reading = at && !at.rest && !at.before && at.keys.length ? passageOf(at) : null;
      const button = g.member
        ? h('button', { type: 'button', class: 'btn small', onclick: () => { finding = false; openGroup(g.id); } }, L('gr.openGroup'))
        : g.asked
          ? h('button', { type: 'button', class: 'btn small', title: L('gr.takeBack'), onclick: async () => { if (await attempt(() => api.joinOpen(g.id, true))) { g.asked = false; card.replaceWith(foundCard(g)); } } }, icon('check'), L('gr.asked'))
          : h('button', {
            type: 'button', class: 'btn small primary',
            onclick: async () => {
              const done = await attempt(() => api.joinOpen(g.id));
              if (!done) return;
              if (done.status === 'active') {
                finding = false;
                await account.refresh();
                await loadList();
                openGroup(g.id);
              } else {
                g.asked = true;
                card.replaceWith(foundCard(g));
                shell.notify(L('gr.askedNote', { name: g.name }));
              }
            },
          }, g.visibility === 'open' ? L('gr.join') : L('gr.askToJoin'));
      const card = h('article', { class: 'grc-found', dataset: { group: g.id } },
        h('div', { class: 'grc-found-head' }, mark(g.name),
          h('span', { class: 'grc-found-name' }, h('b', {}, g.name),
            h('small', {}, [L('gr.nPeople', { n: g.people }), g.leader ? L('gr.ledBy', { name: g.leader }) : null].filter(Boolean).join(' · ')))),
        g.about ? h('p', { class: 'grc-found-about', dir: 'auto' }, g.about) : null,
        h('div', { class: 'grc-found-foot' },
          reading ? h('span', { class: 'grc-chip' }, icon('book'), L('gr.todayIs', { passage: reading })) : h('span', { class: 'grc-chip is-quiet' }, g.visibility === 'open' ? L('gr.vis.open') : L('gr.vis.ask')),
          h('span', { class: 'spacer' }), button));
      return card;
    }

    /**
     * "Have a code?": the code a leader read out or wrote up (KX7M-4QPA),
     * typed in any case, with or without the dash; it opens the invite.
     */
    function codeForm() {
      const field = h('input', {
        type: 'text', id: 'grc-code', class: 'grc-code-field', maxlength: 12, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
        placeholder: 'KX7M-4QPA', 'aria-label': L('gr.codeAsk'),
      });
      const go = h('button', { type: 'submit', class: 'btn small primary', disabled: true }, L('gr.codeGo'));
      const clean = () => field.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      field.addEventListener('input', () => { go.disabled = clean().length !== 8; });
      return h('form', {
        class: 'grc-code-form',
        onsubmit: (e) => {
          e.preventDefault();
          const code = clean();
          if (code.length !== 8) return;
          finding = false;
          invite = code;
          showInvite(code);
        },
      }, h('label', { class: 'grc-code-ask', for: 'grc-code' }, L('gr.codeAsk')), h('span', { class: 'field-inline is-code' }, icon('key'), field, go));
    }

    function drawNoGroup() {
      if (mine.length) { drawToday(); layout(); return; }
      fill(convEl, h('div', { class: 'grc-empty' },
        h('span', { class: 'grc-big' }, icon('gather')),
        h('p', {}, canStart ? L('gr.noneStart') : L('gr.noneAsk')),
        canStart ? h('button', { type: 'button', class: 'btn primary', onclick: () => newGroup() }, icon('plus'), L('gr.start')) : null,
        h('button', { type: 'button', class: 'btn', onclick: () => findGroups() }, icon('key'), L('gr.codeOrFind'))));
      layout();
    }

    /** A small ring, filled as far as the day's readings are done. */
    function ring(share) {
      const el = h('span', { class: 'grc-ring', 'aria-hidden': 'true' });
      el.style.setProperty('--done', String(share));
      return el;
    }

    /**
     * Today, across the member's groups: each one's reading and whether it is
     * read, what its leader holds at the top, and what is unread.
     */
    function drawToday() {
      const days = mine.map((g) => {
        const at = g.plan ? planDay(g.plan, category, today()) : null;
        return { g, passage: at && !at.rest && !at.before && at.keys.length ? passageOf(at) : null };
      });
      const due = days.filter((d) => d.passage);
      const done = due.filter((d) => d.g.read).length;
      // Beside the list, what the list cannot show: the day's passages, each
      // once however many groups read it, and the verses groups are holding
      // up. The groups themselves (their last word, what is unread) are the
      // list's, and are not said twice.
      const passages = new Map();
      for (const d of due) {
        const had = passages.get(d.passage) ?? { passage: d.passage, groups: [] };
        had.groups.push(d.g);
        passages.set(d.passage, had);
      }
      const rows = [...passages.values()].map(({ passage, groups }) => {
        const read = groups.every((g) => g.read);
        const next = groups.find((g) => !g.read) ?? groups[0];
        return h('li', { class: `grc-today-row${read ? ' is-read' : ''}` },
          h('span', { class: 'grc-day-mark' }, icon(read ? 'check' : 'book')),
          h('span', { class: 'grc-today-what' }, h('b', {}, passage), h('small', {}, groups.map((g) => g.name).join(' · '))),
          h('button', {
            type: 'button', class: `btn small${read ? '' : ' primary'}`,
            onclick: async () => { await openGroup(next.id, { quiet: true }); openReading(today()); },
          }, read ? L('gr.readAgain') : L('gr.read')));
      });
      const pins = mine.filter((g) => g.pin?.kind === 'verse').map((g) => {
        const v = g.pin.verse;
        return h('button', { type: 'button', class: 'grc-day-pin is-verse grc-today-pin', onclick: () => openGroup(g.id) },
          h('q', { dir: 'auto' }, v.quote),
          h('small', {}, `${shell.workspace.refLabel(v.book, v.chapter, v.verse, v.to ?? null)} · ${g.name}`));
      });
      fill(convEl, h('div', { class: 'grc-today' },
        h('header', { class: 'grc-today-head' },
          h('small', {}, dates.day(`${today()}T12:00:00Z`)),
          h('h2', {}, L('gr.todayTitle')),
          due.length ? h('div', { class: 'grc-today-sum' },
            ring(done / due.length),
            h('span', {}, done === due.length ? L('gr.allReadToday') : L('gr.nOfReadToday', { n: done, of: due.length }))) : null),
        rows.length
          ? h('section', { class: 'grc-today-sec' }, h('h3', {}, L('gr.toReadToday')), h('ul', { class: 'grc-today-list' }, rows))
          : h('section', { class: 'grc-today-sec is-none' }, h('h3', {}, L('gr.nothingToday')), h('p', {}, L('gr.nothingTodayNote'))),
        pins.length ? h('section', { class: 'grc-today-sec' }, h('h3', {}, L('gr.heldUp')), h('div', { class: 'grc-today-pins' }, pins)) : null));
    }

    function mark(name, size = '') {
      return h('span', { class: `grc-mark${size ? ` is-${size}` : ''}`, 'aria-hidden': 'true' }, groupArt(name));
    }

    function shortTime(at) {
      const t = at * 1000;
      const d = localDate(new Date(t));
      if (d === today()) return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      if (dayNumber(today()) - dayNumber(d) < 7) return dates.weekday(Date.UTC(...d.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))));
      return dates.date(t);
    }

    // ------------------------------------------------------------ a group

    async function openGroup(id, { quiet = false } = {}) {
      finding = false;
      clearInterval(poller);
      const shown = await attempt(() => api.get(id, today(), weekDays()[0]));
      if (!shown) { open = null; drawNoGroup(); return; }
      const sameGroup = open?.id === id;
      open = { id, group: shown.group, people: shown.people, asking: shown.asking ?? [] };
      if (!sameGroup) { side = null; replyTo = null; readingDay = null; chat = { posts: [], more: false }; }
      const got = await attempt(() => api.posts(id));
      if (!got) return;
      chat = { posts: got.posts, more: got.more };
      drawConv();
      if (side) drawSide();
      layout();
      drawList();
      markSeen();
      poller = setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
      // Ready to write on a desktop; on a phone that would be the keyboard up unasked.
      if (!quiet && !shell.phone?.on) convEl.querySelector('.grc-input')?.focus({ preventScroll: true });
    }

    /** What came since the last message held, added at the foot. */
    async function poll() {
      if (!open) return;
      const last = chat.posts.at(-1)?.id;
      const got = last ? await api.posts(open.id, { after: last }).catch(() => null) : await api.posts(open.id).catch(() => null);
      if (!got || !page) return;
      const fresh = got.posts.filter((p) => !chat.posts.some((q) => q.id === p.id));
      convEl.querySelectorAll('.grc-msg.is-sending').forEach((el) => el.remove());
      if (!fresh.length) return;
      const list = convEl.querySelector('.grc-msgs');
      const atFoot = list && list.scrollHeight - list.scrollTop - list.clientHeight < 80;
      for (const p of fresh) {
        const before = chat.posts.at(-1);
        chat.posts.push(p);
        list?.append(...messageNodes(p, before));
      }
      if (atFoot || fresh.some((p) => p.mine)) list?.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
      markSeen();
      if (side === 'read') drawFaces();
    }

    /** What waits across the groups, for the ribbon's dot and the phone's More. */
    /** The count of invites, kept with what the list shows. */
    function noteInvites() {
      const groups = member()?.groups;
      if (!groups || groups.invites === asked.length) return;
      groups.invites = asked.length;
      shell.refreshCommands();
    }

    function noteUnread() {
      const groups = member()?.groups;
      if (!groups) return;
      const total = mine.reduce((n, g) => n + (g.unread ?? 0), 0);
      if (groups.unread === total) return;
      groups.unread = total;
      shell.refreshCommands();
    }

    function markSeen() {
      const last = chat.posts.at(-1)?.id;
      if (!open || !last) return;
      const row = mine.find((g) => g.id === open.id);
      if (row?.unread) { row.unread = 0; noteUnread(); drawList(); }
      api.seen(open.id, last).catch(() => {});
    }

    function drawConv() {
      const g = open.group;
      writing = false;
      convEl.classList.remove('is-writing');
      const head = h('header', { class: 'grc-bar grc-head' },
        narrow ? h('button', { type: 'button', class: 'grc-tool is-back', 'aria-label': L('doc.groups'), onclick: leaveConversation }, icon('chev-back')) : null,
        h('button', { type: 'button', class: 'grc-who', onclick: () => toggleSide('info') },
          mark(g.name, 'small'),
          h('b', {}, g.name),
          h('small', {}, L('gr.nPeople', { n: open.people.length }), ' · ', todayLine() ?? L(`gr.role.${g.role}`))),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'grc-tool', 'aria-label': L('gr.info'), title: L('gr.info'), 'aria-pressed': String(side === 'info'), onclick: () => toggleSide('info') }, icon('info')));
      const msgs = h('div', { class: 'grc-msgs', role: 'log', 'aria-live': 'polite' });
      if (chat.more) msgs.append(olderButton());
      let before = null;
      for (const p of chat.posts) { msgs.append(...messageNodes(p, before)); before = p; }
      if (!chat.posts.length) msgs.append(welcome());
      foldOnScroll(msgs);
      fill(convEl, head, top(),
        g.status === 'paused' ? h('p', { class: 'gr-paused' }, L('gr.pausedNote'), g.status_note ? ` ${g.status_note}` : '') : null,
        msgs, composer());
      requestAnimationFrame(() => {
        msgs.scrollTop = msgs.scrollHeight;
        // Grown past the screen: the name goes into the phone's bar.
        if (!longChats.has(g.id) && msgs.scrollHeight > msgs.clientHeight + 4) phoneHead();
      });
    }

    /** Today's reading of the open group, for its head: "Psalm 23 today". */
    function todayLine() {
      const plan = open?.group?.plan;
      const at = plan ? planDay(plan, category, today()) : null;
      return at && !at.rest && !at.before && at.keys.length ? L('gr.todayIs', { passage: passageOf(at) }) : null;
    }

    function welcome() {
      const g = open.group;
      const cards = [h('button', { type: 'button', class: 'grc-card', onclick: () => toggleSide('info', true) },
        h('span', { class: 'grc-card-ic' }, icon('people')), h('b', {}, L('gr.invitePeople')), h('small', {}, L('gr.invitePeopleNote')))];
      if (leads() && !g.plan) {
        cards.push(h('button', { type: 'button', class: 'grc-card', onclick: () => readingsEditor() },
          h('span', { class: 'grc-card-ic' }, icon('book')), h('b', {}, L('gr.chooseReading')), h('small', {}, L('gr.chooseReadingNote'))));
      }
      return h('div', { class: 'grc-welcome' }, mark(g.name, 'big'),
        h('b', {}, leads() ? L('gr.ready', { name: g.name }) : L('gr.welcomeTo', { name: g.name })),
        h('p', {}, leads() ? L('gr.readyNote') : L('gr.welcomeNote')),
        h('div', { class: 'grc-cards' }, leads() ? cards : []));
    }

    function olderButton() {
      const button = h('button', { type: 'button', class: 'btn small grc-older' }, L('gr.older'));
      button.addEventListener('click', async () => {
        button.disabled = true;
        const got = await attempt(() => api.posts(open.id, { before: chat.posts[0].id }));
        if (!got) { button.disabled = false; return; }
        const list = convEl.querySelector('.grc-msgs');
        const from = list.scrollHeight - list.scrollTop;
        chat.posts = [...got.posts, ...chat.posts];
        chat.more = got.more;
        // Drawn again from the top, kept where the reader was.
        list.replaceChildren(...(chat.more ? [olderButton()] : []));
        let before = null;
        for (const p of chat.posts) { list.append(...messageNodes(p, before)); before = p; }
        list.scrollTop = list.scrollHeight - from;
      });
      return button;
    }

    // ---- today's reading, at the top

    function passageOf(at) {
      if (at.reading) return readingLabel(at.reading);
      return keysLabel(at.keys);
    }

    function readingLabel(r) {
      const name = shell.workspace.bookName(r.book);
      if (r.toChapter) return `${name} ${r.chapter}–${r.toChapter}`;
      if (r.verse) return `${name} ${r.chapter}:${r.verse}${r.toVerse && r.toVerse !== r.verse ? `–${r.toVerse}` : ''}`;
      return `${name} ${r.chapter}`;
    }

    function keysLabel(keys) {
      const parts = keys.map(parseChapterKey).filter(Boolean);
      if (!parts.length) return '';
      const first = parts[0];
      const last = parts.at(-1);
      const name = shell.workspace.bookName(first.book);
      if (parts.length === 1) return `${name} ${first.chapter}`;
      if (first.book === last.book) return `${name} ${first.chapter}–${last.chapter}`;
      return `${name} ${first.chapter} – ${shell.workspace.bookName(last.book)} ${last.chapter}`;
    }

    /** A day's passage of the open group (today's unless named), as a reading: { book, chapter, toChapter?, verse?, toVerse? } */
    function todayReading(day = today()) {
      const plan = open?.group.plan;
      if (!plan) return null;
      const at = planDay(plan, category, day);
      if (at.rest || at.before || !at.keys.length) return { at, reading: null };
      if (at.reading) return { at, reading: at.reading };
      const first = parseChapterKey(at.keys[0]);
      const last = parseChapterKey(at.keys.at(-1));
      return { at, reading: first.book === last.book && last.chapter > first.chapter ? { book: first.book, chapter: first.chapter, toChapter: last.chapter } : { book: first.book, chapter: first.chapter } };
    }

    /** The week the strip shows, Monday to Sunday, around today. */
    function weekDays() {
      const n = dayNumber(today());
      const monday = n - ((new Date(`${today()}T12:00:00Z`).getUTCDay() + 6) % 7);
      return Array.from({ length: 7 }, (_, i) => isoOf(monday + i));
    }

    /** Whether the member read the group's passage on that day. */
    function readOn(day) {
      if (day === today()) return Boolean(open.people.find((p) => p.id === member().id)?.read);
      return (open.group.read_days ?? []).includes(day);
    }

    /**
     * The top of the conversation: what the leader holds there, then the
     * day's reading with the week. Both fold to a line each while the reader
     * is up in older messages, so the conversation keeps the room.
     */
    function top() {
      // A phone starts folded: the conversation is what it has room for.
      // Folded where the height is short: one part at a time, or a phone on its side.
      const short = narrow || (Boolean(shell.phone?.on) && window.innerHeight < 520);
      const box = h('div', { class: `grc-top${short ? ' is-folded' : ''}` }, pinCard(), readingCard());
      // Folded, a press anywhere but a button opens it.
      box.addEventListener('click', (e) => {
        if (!box.classList.contains('is-folded') || e.target.closest('button')) return;
        e.stopPropagation();
        box.classList.remove('is-folded');
      }, true);
      return box;
    }

    function drawTop() {
      const slot = convEl.querySelector('.grc-top');
      if (!slot) return;
      const folded = slot.classList.contains('is-folded');
      const next = top();
      next.classList.toggle('is-folded', folded);
      slot.replaceWith(next);
    }

    /** Folded while the reader is well up the conversation; open again near its foot. */
    function foldOnScroll(list) {
      list.addEventListener('scroll', () => {
        const slot = convEl.querySelector('.grc-top');
        if (!slot) return;
        const fromFoot = list.scrollHeight - list.scrollTop - list.clientHeight;
        if (fromFoot > 240) slot.classList.add('is-folded');
        else if (fromFoot < 48 && !narrow && !(shell.phone?.on && window.innerHeight < 520)) slot.classList.remove('is-folded');
      }, { passive: true });
    }

    function pinCard() {
      const pin = open.group.pin;
      if (!pin) return null;
      const tools = leads() ? h('button', {
        type: 'button', class: 'grc-tool grc-pin-tool', 'aria-label': L('gr.unpin'), title: L('gr.unpin'),
        onclick: (e) => { e.stopPropagation(); setPin(null); },
      }, icon('x')) : null;
      if (pin.kind === 'verse') {
        const v = pin.verse;
        const ref = shell.workspace.refLabel(v.book, v.chapter, v.verse, v.to ?? null);
        return h('div', { class: 'grc-pin is-verse', role: 'button', tabindex: 0, title: L('gr.openVerse', { ref }), onclick: () => readVerse(v), onkeydown: (e) => { if (e.key === 'Enter') readVerse(v); } },
          h('span', { class: 'grc-pin-ic' }, icon('pin')),
          h('span', { class: 'grc-pin-body' },
            h('q', { class: 'grc-pin-words', dir: 'auto' }, v.quote),
            h('small', { class: 'grc-pin-ref' }, ref)),
          tools);
      }
      const name = pin.by?.name ?? L('gr.someone');
      return h('div', { class: 'grc-pin', role: 'button', tabindex: 0, title: L('gr.pinnedBy', { name }), onclick: () => jumpTo(pin.id), onkeydown: (e) => { if (e.key === 'Enter') jumpTo(pin.id); } },
        h('span', { class: 'grc-pin-ic' }, icon('pin')),
        h('span', { class: 'grc-pin-body' },
          h('span', { class: 'grc-pin-text', dir: 'auto' }, pin.body),
          h('small', { class: 'grc-pin-ref' }, name)),
        tools);
    }

    function readingCard() {
      const plan = open.group.plan;
      if (!plan) {
        return leads() ? h('div', { class: 'grc-reading is-quiet' }, h('span', { class: 'grc-reading-ic' }, icon('book')), h('span', { class: 'grc-reading-text' }, h('b', {}, L('gr.noPlan'))),
          h('button', { type: 'button', class: 'btn small', onclick: () => readingsEditor() }, L('gr.chooseReading'))) : null;
      }
      const { at, reading } = todayReading();
      if (!reading) {
        const text = at.before ? L('gr.startsOn', { date: dates.date(`${plan.start}T12:00:00`) }) : at.rest ? L('gr.restDay') : L('gr.planDone');
        return h('div', { class: 'grc-reading is-quiet' }, h('span', { class: 'grc-reading-ic' }, icon(at.rest ? 'sun' : 'book')), h('span', { class: 'grc-reading-text' }, h('b', {}, text)),
          leads() && !at.before && !at.rest ? h('button', { type: 'button', class: 'btn small', onclick: () => readingsEditor() }, L('gr.chooseReading')) : null,
          at.rest ? null : week());
      }
      const readers = open.people.filter((p) => p.read);
      // Everyone, when nobody keeps it to themselves and each one has read.
      const everyone = open.people.length > 1 && open.people.every((p) => p.read === true);
      const mineRead = readOn(today());
      return h('div', { class: `grc-reading${everyone ? ' is-all' : ''}${mineRead ? ' is-read' : ''}` },
        h('span', { class: 'grc-reading-ic' }, icon(mineRead ? 'check' : 'book')),
        h('span', { class: 'grc-reading-text' },
          h('small', {}, everyone ? L('gr.everyoneRead') : plan.kind === 'list' && plan.readings.length === 1 ? L('gr.today') : L('gr.todayDay', { day: at.day, days: at.days })),
          h('b', {}, readingLabel(reading))),
        readers.length ? h('span', { class: 'grc-faces', title: readers.map((p) => p.name).join(', ') },
          readers.slice(0, 4).map((p) => avatar(p, 'acct-avatar tiny')),
          h('small', {}, L('gr.nRead', { n: readers.length, of: open.people.length }))) : null,
        h('button', { type: 'button', class: `btn small${mineRead ? '' : ' primary'}`, onclick: () => openReading(today()) }, mineRead ? L('gr.readAgain') : L('gr.read')),
        week());
    }

    /** Seven days, each one's reading: read, missed, today, to come, or a day of rest. */
    function week() {
      const plan = open.group.plan;
      const cells = weekDays().map((day) => {
        const at = planDay(plan, category, day);
        const has = !at.rest && !at.before && at.keys.length > 0;
        const done = has && readOn(day);
        const past = day < today();
        const state = !has ? 'none' : done ? 'read' : day === today() ? 'today' : past ? 'missed' : 'later';
        const label = has ? passageOf(at) : at.rest ? L('gr.restDay') : '';
        const weekday = dates.weekday(Date.UTC(...day.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))));
        return h('button', {
          type: 'button', class: 'grc-day-cell', dataset: { state, day },
          disabled: !has || day > today(),
          title: label ? `${weekday} · ${label}${done ? ` · ${L('gr.readIt')}` : ''}` : weekday,
          onclick: () => openReading(day),
        }, h('span', { class: 'grc-day-dot' }, done ? icon('check') : null), h('small', {}, weekday.slice(0, 2)));
      });
      return h('div', { class: 'grc-week', role: 'group', 'aria-label': L('gr.thisWeek') }, cells);
    }

    // ---- messages

    /** A message, with a day's line before it when the day changed. */
    function messageNodes(p, before) {
      const out = [];
      const day = localDate(new Date(p.created_at * 1000));
      if (!before || localDate(new Date(before.created_at * 1000)) !== day) {
        out.push(h('div', { class: 'grc-day' }, h('span', {}, day === today() ? L('gr.today') : dayNumber(today()) - dayNumber(day) === 1 ? L('gr.yesterday') : dates.date(p.created_at * 1000))));
      }
      const run = before && before.by?.id === p.by?.id && !before.nameless && p.kind !== 'prayer' && before.kind !== 'prayer'
        && p.created_at - before.created_at < RUN_SECONDS && localDate(new Date(before.created_at * 1000)) === day;
      out.push(message(p, run));
      return out;
    }

    function message(p, run) {
      if (p.kind === 'prayer') return prayerMessage(p);
      const name = p.mine ? L('gr.you') : p.by?.name ?? L('gr.someone');
      const bubble = h('div', { class: 'grc-bubble' },
        !run && !p.mine ? h('b', { class: 'grc-name', style: { color: nameColour(p.by?.id) } }, name) : null,
        p.parent ? h('button', { type: 'button', class: 'grc-quoted', onclick: () => jumpTo(p.parent.id) },
          h('b', {}, p.parent.name ?? L('gr.someone')), h('span', {}, p.parent.body ?? L('gr.gone'))) : null,
        p.verse ? h('button', { type: 'button', class: 'grc-verse', onclick: () => readVerse(p.verse) },
          h('b', {}, `${shell.workspace.refLabel(p.verse.book, p.verse.chapter, p.verse.verse, p.verse.to ?? null)}`),
          h('span', {}, p.verse.quote)) : null,
        h('p', { class: 'grc-text', dir: 'auto' }, p.body),
        h('small', { class: 'grc-time', title: dates.dateTime(p.created_at * 1000) }, new Date(p.created_at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })));
      const reacts = h('div', { class: 'grc-reacts' }, REACTIONS.filter(([k]) => p.reactions?.[k]).map(([k, glyph]) => h('button', {
        type: 'button', class: `grc-react${p.reacted?.[k] ? ' is-on' : ''}`, 'aria-pressed': String(Boolean(p.reacted?.[k])),
        onclick: () => react(p, k),
      }, glyph, ' ', String(p.reactions[k]))));
      const tools = h('div', { class: 'grc-tools' },
        REACTIONS.map(([k, glyph]) => h('button', { type: 'button', 'aria-label': L(`gr.react.${k}`), title: L(`gr.react.${k}`), onclick: () => react(p, k) }, glyph)),
        h('button', { type: 'button', 'aria-label': L('gr.reply'), title: L('gr.reply'), onclick: () => startReply(p) }, icon('undo')),
        h('button', { type: 'button', class: 'grc-more', 'aria-label': L('gr.postMenu'), title: L('gr.postMenu'), onclick: (e) => messageMenu(e.currentTarget, p) }, icon('more')));
      const el = h('div', { class: `grc-msg${p.mine ? ' is-mine' : ''}${run ? ' is-run' : ''}`, dataset: { post: p.id } },
        !p.mine ? (run ? h('span', { class: 'grc-gap' }) : (p.by ? avatar(p.by, 'acct-avatar small') : h('span', { class: 'acct-avatar small is-initial' }, '?'))) : null,
        h('div', { class: 'grc-body' }, bubble, reacts), tools);
      // A touch on the bubble shows its tools, as a long press would elsewhere.
      bubble.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const on = !el.classList.contains('is-picked');
        convEl.querySelectorAll('.grc-msg.is-picked').forEach((m) => m.classList.remove('is-picked'));
        el.classList.toggle('is-picked', on);
      });
      return el;
    }

    /**
     * A prayer request: its own card in the conversation, never part of a
     * run, with I prayed (and how many have) and, once it is, Answered.
     */
    function prayerMessage(p) {
      const name = p.mine ? L('gr.you') : p.by?.name ?? L('gr.someoneAsked');
      const canAnswer = p.mine || leads();
      const prayed = p.reactions?.prayed ?? 0;
      const tags = [
        p.seen_by === 'leaders' ? h('span', { class: 'grc-ptag', title: L('gr.leadersOnlyNote') }, icon('lock'), L('gr.leadersOnly')) : null,
        p.nameless && (p.mine || leads()) ? h('span', { class: 'grc-ptag', title: L('gr.namelessNote') }, icon('eye'), L('gr.nameless')) : null,
      ];
      const card = h('div', { class: `grc-prayer${p.answered_at ? ' is-answered' : ''}` },
        h('div', { class: 'grc-prayer-head' },
          h('span', { class: 'grc-prayer-ic', 'aria-hidden': 'true' }, p.answered_at ? icon('check') : '🙏'),
          h('span', { class: 'grc-prayer-who' },
            h('b', {}, p.answered_at ? L('gr.answeredPrayer') : L('gr.prayerRequest')),
            h('small', {}, name, ' · ', shortTime(p.created_at))),
          ...tags),
        h('p', { class: 'grc-text', dir: 'auto' }, p.body),
        p.answered_at ? h('p', { class: 'grc-answered' }, icon('check'), L('gr.answeredOn', { date: dates.date(p.answered_at * 1000) })) : null,
        h('div', { class: 'grc-prayer-foot' },
          h('button', {
            type: 'button', class: `grc-prayed${p.reacted?.prayed ? ' is-on' : ''}`, 'aria-pressed': String(Boolean(p.reacted?.prayed)),
            onclick: () => react(p, 'prayed'),
          }, '🙏 ', p.reacted?.prayed ? L('gr.iPrayed') : L('gr.iWillPray')),
          prayed ? h('small', { class: 'grc-prayed-n' }, L('gr.nPrayed', { n: prayed })) : null,
          h('span', { class: 'spacer' }),
          canAnswer ? h('button', { type: 'button', class: 'grc-link', onclick: () => markAnswered(p, !p.answered_at) }, p.answered_at ? L('gr.notAnswered') : L('gr.markAnswered')) : null,
          h('button', { type: 'button', class: 'grc-link', onclick: () => startReply(p) }, L('gr.reply')),
          h('button', { type: 'button', class: 'grc-tool grc-more', 'aria-label': L('gr.postMenu'), title: L('gr.postMenu'), onclick: (e) => messageMenu(e.currentTarget, p) }, icon('more'))));
      return h('div', { class: `grc-msg is-prayer-msg${p.mine ? ' is-mine' : ''}`, dataset: { post: p.id } }, card);
    }

    async function markAnswered(p, on) {
      if (!await attempt(() => api.answered(open.id, p.id, on))) return;
      p.answered_at = on ? Math.floor(Date.now() / 1000) : null;
      redrawMessage(p);
      if (on) shell.notify(L('gr.praiseGod'));
      if (side === 'info') drawInfo();
    }

    /** A colour a person's name keeps in every group: theirs, from their number. */
    function nameColour(id) {
      const hues = [152, 18, 216, 42, 330, 268, 190, 0];
      return `hsl(${hues[Number(id ?? 0) % hues.length]} 55% 68%)`;
    }

    function jumpTo(id) {
      const el = convEl.querySelector(`.grc-msg[data-post="${id}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add('is-flash');
      setTimeout(() => el.classList.remove('is-flash'), 1200);
    }

    function redrawMessage(p) {
      const el = convEl.querySelector(`.grc-msg[data-post="${p.id}"]`);
      if (!el) return;
      el.replaceWith(message(p, el.classList.contains('is-run')));
    }

    async function react(p, kind) {
      const on = !p.reacted?.[kind];
      p.reacted = { ...p.reacted, [kind]: on };
      p.reactions = { ...p.reactions, [kind]: Math.max(0, (p.reactions?.[kind] ?? 0) + (on ? 1 : -1)) };
      redrawMessage(p);
      if (!await attempt(() => api.react(open.id, p.id, kind, on))) {
        p.reacted = { ...p.reacted, [kind]: !on };
        p.reactions = { ...p.reactions, [kind]: Math.max(0, p.reactions[kind] + (on ? -1 : 1)) };
        redrawMessage(p);
      }
    }

    function messageMenu(button, p) {
      const name = p.by?.name ?? L('gr.someone');
      openMenu(button, [
        { id: 'reply', title: L('gr.reply'), icon: 'undo', run: () => startReply(p) },
        { id: 'copy', title: L('gr.copyText'), icon: 'copy', run: async () => { try { await navigator.clipboard.writeText(p.body); shell.notify(L('gr.copiedText')); } catch (err) { shell.notify(err.message, 'error'); } } },
        ...(p.verse ? [{ id: 'verse', title: L('gr.openVerse', { ref: shell.workspace.refLabel(p.verse.book, p.verse.chapter, p.verse.verse, p.verse.to ?? null) }), icon: 'book-open', run: () => readVerse(p.verse) }] : []),
        ...(leads() ? [open.group.pin?.kind === 'post' && open.group.pin.id === p.id
          ? { id: 'unpin', title: L('gr.unpin'), icon: 'pin', run: () => setPin(null) }
          : { id: 'pin', title: L('gr.pinMessage'), icon: 'pin', run: () => setPin({ post: p.id }) }] : []),
        ...(p.mine || leads() ? [{ id: 'remove', title: L('gr.removePost'), icon: 'trash', run: () => removePost(p) }] : []),
        ...(!p.mine ? [{ id: 'report', title: L('gr.report'), icon: 'alert', run: () => reportPost(p) }] : []),
        ...(!p.mine && p.by ? [{ id: 'hide', title: L('gr.hide', { name }), icon: 'eye', run: () => hidePerson(p.by) }] : []),
      ]);
    }

    async function removePost(p) {
      if (!await shell.confirm({ title: L('gr.removePostTitle'), body: p.mine ? L('gr.removeOwnBody') : L('gr.removeBody'), confirm: L('gr.removePost'), danger: true })) return;
      if (!await attempt(() => api.removePost(open.id, p.id))) return;
      chat.posts = chat.posts.filter((q) => q.id !== p.id);
      convEl.querySelector(`.grc-msg[data-post="${p.id}"]`)?.remove();
      if (open.group.pin?.kind === 'post' && open.group.pin.id === p.id) { open.group.pin = null; drawTop(); }
    }

    async function reportPost(p) {
      const answer = await shell.form({
        title: L('gr.reportTitle'), lede: L('gr.reportLede'), confirm: L('gr.report'),
        fields: [{ id: 'reason', label: L('gr.reportWhy'), type: 'text', placeholder: L('gr.reportPh') }],
      });
      if (!answer) return;
      if (!answer.reason?.trim()) { shell.notify(L('gr.reportWhyFirst'), 'error'); return; }
      if (await attempt(() => api.report(open.id, p.id, answer.reason.trim()))) shell.notify(L('gr.reported'));
    }

    async function hidePerson(person) {
      if (!await shell.confirm({ title: L('gr.hideTitle', { name: person.name }), body: L('gr.hideBody'), confirm: L('gr.hide', { name: person.name }) })) return;
      if (!await attempt(() => api.hide(person.id, true))) return;
      shell.notify(L('gr.hidden', { name: person.name }));
      chat.posts = chat.posts.filter((q) => q.by?.id !== person.id || q.mine);
      drawConv();
    }

    // ---- the box

    function composer() {
      const input = h('textarea', { class: 'grc-input', rows: 1, maxlength: 2000, placeholder: L('gr.messageTo', { name: open.group.name }), 'aria-label': L('gr.message') });
      const sendButton = h('button', { type: 'submit', class: 'grc-send', 'aria-label': L('gr.send'), title: L('gr.send') }, icon('arrow-up'));
      const plus = h('button', { type: 'button', class: 'grc-plus', 'aria-label': L('gr.attach'), title: L('gr.attach') }, icon('plus'));
      plus.addEventListener('click', () => {
        const items = [
          { id: 'pick', title: L('gr.attachPassage'), icon: 'book', run: () => pickReading({ title: L('gr.attachPassage'), done: (r) => attachReading(r) }) },
          { id: 'prayer', title: L('gr.askPrayer'), icon: 'heart', run: () => { asking = { private: false, nameless: false }; replyTo = null; drawExtra(); if (shell.phone?.on) setWriting(true); else input.focus(); } },
        ];
        const t = todayReading();
        if (t?.reading) items.unshift({ id: 'today', title: L('gr.attachToday', { passage: readingLabel(t.reading) }), icon: 'book-open', run: () => attachReading(t.reading) });
        openMenu(plus, items);
      });
      const extra = h('div', { class: 'grc-extra' });
      const form = h('form', { class: 'grc-box' }, extra, h('div', { class: 'grc-box-row' }, plus, input, sendButton));
      const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; };
      input.addEventListener('input', grow);
      // On a phone, writing while the box has the keyboard (setWriting).
      input.addEventListener('focus', () => { if (shell.phone?.on) setWriting(true); });
      input.addEventListener('blur', () => { clearTimeout(letGo); letGo = setTimeout(() => { if (document.activeElement !== input) setWriting(false); }, 220); });
      // + and Send leave the keyboard where it is: a press on them is not the box let go.
      for (const b of [plus, sendButton]) b.addEventListener('pointerdown', (e) => { if (shell.phone?.on && document.activeElement === input) e.preventDefault(); });
      input.addEventListener('keydown', (e) => {
        // Enter sends on a keyboard; a phone's Enter is a new line, and its button sends.
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !document.body.dataset.phone) { e.preventDefault(); form.requestSubmit(); }
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) { input.focus(); return; }
        const data = { body: text };
        if (asking) Object.assign(data, { prayer: true, ...(asking.private ? { private: true } : {}), ...(asking.nameless ? { nameless: true } : {}) });
        else if (replyTo) data.parent = replyTo.id;
        if (attached) data.verse = { book: attached.book, chapter: attached.chapter, verse: attached.verse, ...(attached.to ? { to: attached.to } : {}), translation: attached.translation, quote: attached.quote };
        // Shown at once, as sending; the site's own copy takes its place.
        const pending = message({
          id: 0, created_at: Date.now() / 1000, body: text, mine: true, by: member(), verse: data.verse ?? null,
          kind: data.prayer ? 'prayer' : 'thought', seen_by: data.private ? 'leaders' : 'all', nameless: Boolean(data.nameless),
          parent: !data.prayer && replyTo ? { id: replyTo.id, name: replyTo.by?.name, body: replyTo.body } : null, reactions: {}, reacted: {},
        }, false);
        pending.classList.add('is-sending');
        const list = convEl.querySelector('.grc-msgs');
        list.querySelector('.grc-welcome')?.remove();
        list.append(pending);
        list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
        input.value = ''; grow();
        replyTo = null; attached = null; asking = null; drawExtra();
        if (!await attempt(() => api.write(open.id, data))) { pending.remove(); input.value = text; grow(); return; }
        await poll();
        loadList();
      });
      requestAnimationFrame(drawExtra);
      return form;
    }

    /** Above the box: the message answered, and the verse going with it. */
    function drawExtra() {
      const extra = convEl.querySelector('.grc-extra');
      if (!extra) return;
      const input = convEl.querySelector('.grc-input');
      if (input) input.placeholder = asking ? L('gr.prayerPh') : L('gr.messageTo', { name: open.group.name });
      const g = open.group;
      const toggle = (key, label, note) => h('button', {
        type: 'button', class: 'grc-ptoggle', 'aria-pressed': String(asking[key]), title: note,
        onclick: () => { asking[key] = !asking[key]; drawExtra(); },
      }, h('span', { class: 'grc-ptoggle-box' }, asking[key] ? icon('check') : null), label);
      fill(extra,
        asking ? h('div', { class: 'grc-pending is-prayer' }, h('span', { class: 'grc-prayer-ic', 'aria-hidden': 'true' }, '🙏'),
          h('span', {}, h('b', {}, L('gr.prayerRequest')),
            h('span', { class: 'grc-ptoggles' },
              g.prayer_private ? toggle('private', L('gr.leadersOnly'), L('gr.leadersOnlyNote')) : null,
              g.prayer_nameless ? toggle('nameless', L('gr.withoutName'), L('gr.namelessNote')) : null)),
          h('button', { type: 'button', 'aria-label': L('cmd.cancel'), onclick: () => { asking = null; drawExtra(); } }, icon('x'))) : null,
        replyTo ? h('div', { class: 'grc-pending' }, icon('undo'), h('span', {}, h('b', {}, L('gr.replyingTo', { name: replyTo.mine ? L('gr.you') : replyTo.by?.name ?? L('gr.someone') })), h('small', {}, replyTo.body)),
          h('button', { type: 'button', 'aria-label': L('cmd.cancel'), onclick: () => { replyTo = null; drawExtra(); } }, icon('x'))) : null,
        attached ? h('div', { class: 'grc-pending is-verse' }, icon('book'), h('span', {}, h('b', {}, `${shell.workspace.refLabel(attached.book, attached.chapter, attached.verse, attached.to ?? null)}${attached.short ? ` · ${attached.short}` : ''}`), h('small', {}, attached.quote)),
          h('button', { type: 'button', 'aria-label': L('gr.dropVerse'), onclick: () => { attached = null; drawExtra(); } }, icon('x'))) : null);
    }

    function startReply(p) {
      replyTo = p;
      asking = null;
      drawExtra();
      // Replying is writing: on a phone, its page.
      if (shell.phone?.on) setWriting(true);
      else convEl.querySelector('.grc-input')?.focus();
    }

    async function attachReading(r) {
      const verse = r.verse ?? 1;
      const to = r.verse ? (r.toVerse && r.toVerse !== r.verse ? r.toVerse : null) : null;
      const words = await wordsOf(r.book, r.chapter, verse, to ?? (r.verse ? verse : null));
      if (!words) { shell.notify(L('gr.noText'), 'error'); return; }
      attached = { book: r.book, chapter: r.chapter, verse, to, ...words };
      drawExtra();
      convEl.querySelector('.grc-input')?.focus();
    }

    /** The words of a verse or verses, from the translation being read. */
    async function wordsOf(book, chapter, verse, to) {
      const identify = state.get().translation;
      if (!identify) return null;
      const verses = await store.getChapter(identify, book, chapter).catch(() => null);
      if (!verses) return null;
      const last = to ?? verse;
      const text = Object.entries(verses)
        .filter(([key]) => { const n = parseInt(key, 10); return n >= verse && n <= last; })
        .map(([, v]) => String(v.text ?? '').trim()).join(' ');
      if (!text) return null;
      return { quote: text.slice(0, 1200), translation: identify, short: await shortOf(identify) };
    }

    async function shortOf(identify) {
      const all = await store.list().catch(() => []);
      const t = all.find((x) => x.identify === identify);
      return t?.info?.shortname ?? t?.shortname ?? '';
    }

    // ------------------------------------------------------------ beside the chat

    function toggleSide(what, force = false) {
      side = side === what && !force ? null : what;
      drawSide();
      layout();
      convEl.querySelector('.grc-head .grc-tool[aria-pressed]')?.setAttribute('aria-pressed', String(side === 'info'));
      // The people, the plan and the reports as they are now, drawn again when they come.
      if (side === 'info') refreshGroup();
    }

    function drawSide() {
      if (!side || !open) { fill(sideEl); return; }
      if (side === 'info') drawInfo();
      else drawRead();
    }

    function sideHead(title, sub) {
      sideTitle = { title, sub: sub ?? '' };
      return h('header', { class: 'grc-bar grc-side-head' },
        narrow ? h('button', { type: 'button', class: 'grc-tool is-back', 'aria-label': L('mob.back'), onclick: () => toggleSide(side) }, icon('chev-back')) : null,
        h('b', { class: 'grc-bar-title' }, title),
        sub ? h('small', { class: 'grc-bar-sub' }, sub) : null,
        h('span', { class: 'spacer' }),
        narrow ? null : h('button', { type: 'button', class: 'grc-tool', 'aria-label': L('cmd.close'), title: L('cmd.close'), onclick: () => toggleSide(side) }, icon('x')));
    }

    // ---- the reading

    /** The passage on show beside the chat: a day's, or one a message quoted. */
    let reading = null;
    /** The day whose passage is beside the chat. */
    let readingDay = null;

    /** A day's passage beside the chat, to read and mark read. */
    function openReading(day) {
      readingDay = day;
      side = 'read';
      drawSide();
      layout();
    }

    function readVerse(v) {
      reading = { book: v.book, chapter: v.chapter, mark: v.verse, markTo: v.to ?? v.verse };
      side = 'read';
      drawSide();
      layout();
    }

    async function drawRead() {
      const day = readingDay ?? today();
      const t = todayReading(day);
      const r = reading ?? t?.reading;
      reading = null;
      if (!r) { fill(sideEl, sideHead(L('gr.read')), empty(L('gr.noPlan'))); return; }
      const isToday = t?.reading && r.book === t.reading.book && r.chapter === t.reading.chapter;
      const done = readOn(day);
      const identify = state.get().translation;
      const short = identify ? await shortOf(identify) : '';
      const body = h('div', { class: 'grc-passage verse-text' });
      const readButton = h('button', {
        type: 'button', class: `btn primary${done ? ' is-on' : ''}`, 'aria-pressed': String(done),
        onclick: async () => {
          const on = !done;
          if (!await attempt(() => api.read(open.id, day, on))) return;
          const me = open.people.find((p) => p.id === member().id);
          if (day === today() && me) me.read = on;
          const row = mine.find((g) => g.id === open.id);
          if (row && day === today()) { row.read = on; drawList(); }
          const days = new Set(open.group.read_days ?? []);
          if (on) days.add(day); else days.delete(day);
          open.group.read_days = [...days].sort();
          drawTop();
          readingDay = day;
          await drawRead();
          if (on) askWhatStoodOut(t.reading);
        },
      }, icon('check'), done ? L('gr.readIt') : L('gr.markRead'));
      const when = day === today() ? L('gr.groupReads', { name: open.group.name }) : dates.day(`${day}T12:00:00Z`);
      fill(sideEl, sideHead(r.label ?? readingLabel(r), isToday ? when : short),
        body,
        h('footer', { class: 'grc-side-foot' },
          isToday && done ? h('p', { class: 'grc-stood' }, icon('quote'), L('gr.stoodOut')) : null,
          h('button', { type: 'button', class: 'btn', onclick: () => shell.openChapter(r.book, r.chapter) }, icon('book-open'), L('gr.openInReading')),
          isToday ? readButton : null));
      const last = r.toChapter ?? r.chapter;
      for (let c = r.chapter; c <= last; c += 1) {
        const verses = identify ? await store.getChapter(identify, r.book, c).catch(() => null) : null;
        if (!verses) { body.append(h('p', { class: 'gr-faint' }, L('gr.noText'))); break; }
        if (last > r.chapter) body.append(h('h3', {}, `${shell.workspace.bookName(r.book)} ${c}`));
        for (const [key, v] of Object.entries(verses)) {
          const n = parseInt(key, 10);
          if (r.verse && (n < r.verse || n > (r.toVerse ?? r.verse))) continue;
          const marked = r.mark && n >= r.mark && n <= r.markTo;
          const para = h('p', { class: `grc-v${marked ? ' is-marked' : ''}`, dataset: { verse: n, chapter: c }, tabindex: 0 }, h('sup', {}, key), ' ', String(v.text ?? ''));
          para.addEventListener('click', (e) => { if (!e.target.closest('.grc-vfaces')) verseMenu(para, r.book, c, n); });
          para.addEventListener('keydown', (e) => { if (e.key === 'Enter') verseMenu(para, r.book, c, n); });
          body.append(para);
        }
      }
      drawFaces();
      body.querySelector('.is-marked')?.scrollIntoView({ block: 'center' });
    }

    /** A verse in the reading, pressed: quote it in the chat, or (leading) hold it at the top. */
    function verseMenu(para, book, chapter, verse) {
      sideEl.querySelectorAll('.grc-v.is-picked').forEach((el) => el.classList.remove('is-picked'));
      para.classList.add('is-picked');
      const ref = shell.workspace.refLabel(book, chapter, verse, null);
      openMenu(para, [
        { id: 'quote', title: L('gr.quoteVerse', { ref }), icon: 'quote', run: async () => {
          await attachReading({ book, chapter, verse, toVerse: verse });
          if (narrow) toggleSide(side);
        } },
        ...(leads() ? [{ id: 'pin', title: L('gr.pinVerse', { ref }), icon: 'pin', run: async () => {
          const words = await wordsOf(book, chapter, verse, null);
          if (!words) { shell.notify(L('gr.noText'), 'error'); return; }
          setPin({ verse: { book, chapter, verse, translation: words.translation, quote: words.quote } });
        } }] : []),
      ]);
    }

    /** Once read: what stood out, asked in the box; a verse pressed is quoted there. */
    function askWhatStoodOut(r) {
      const input = convEl.querySelector('.grc-input');
      if (!input || !r) return;
      input.placeholder = L('gr.stoodOutIn', { passage: readingLabel(r) });
      if (!narrow) input.focus({ preventScroll: true });
    }

    /** What is held at the top of the conversation: { post }, { verse }, or nothing. */
    async function setPin(pin) {
      const done = await attempt(() => api.pin(open.id, pin));
      if (!done) return;
      open.group.pin = done.pin;
      const row = mine.find((g) => g.id === open.id);
      if (row) row.pin = done.pin;
      drawTop();
      shell.notify(pin ? L('gr.pinned') : L('gr.unpinned'));
    }

    /** A face by a verse someone wrote about in the chat. */
    function drawFaces() {
      const body = sideEl.querySelector('.grc-passage');
      if (!body) return;
      body.querySelectorAll('.grc-vfaces').forEach((el) => el.remove());
      for (const p of chat.posts) {
        if (!p.verse || !p.by) continue;
        const el = body.querySelector(`.grc-v[data-chapter="${p.verse.chapter}"][data-verse="${p.verse.verse}"]`);
        if (!el) continue;
        let faces = el.querySelector('.grc-vfaces');
        if (!faces) { faces = h('button', { type: 'button', class: 'grc-vfaces', title: L('gr.wroteAbout') }); el.append(faces); }
        if (faces.childElementCount < 3 && !faces.querySelector(`[data-who="${p.by.id}"]`)) {
          const face = avatar(p.by, 'acct-avatar tiny');
          face.dataset.who = p.by.id;
          faces.append(face);
        }
        faces.onclick = () => jumpTo(p.id);
      }
    }

    // ---- the group's info

    function drawInfo() {
      const g = open.group;
      const isLeader = g.role === 'leader';
      const plan = g.plan;
      const coming = [];
      if (plan?.kind === 'list') {
        const days = readingDates(plan);
        plan.readings.forEach((r, i) => { if (days[i] >= today() && coming.length < 3) coming.push([days[i], readingLabel(r)]); });
      }
      const t = todayReading();
      const readingCard = h('div', { class: 'grc-info-card' },
        h('div', { class: 'grc-info-row' }, h('span', { class: 'gr-label' }, L('gr.whatWeRead')), leads() ? h('button', { type: 'button', class: 'btn small', onclick: () => readingsEditor() }, L('gr.edit')) : null),
        !plan ? h('p', { class: 'gr-faint' }, L('gr.noPlan'))
          : plan.kind === 'list'
            ? h('ul', { class: 'grc-coming' }, coming.length ? coming.map(([d, label]) => h('li', {}, h('small', {}, d === today() ? L('gr.today') : dates.weekday(Date.UTC(...d.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))))), label)) : h('li', {}, L('gr.planDone')))
            : h('p', {}, plan.kind === 'ready' ? L(`plan.${plan.id}`) : L('gr.ownPlan'), t?.reading ? ` · ${L('gr.todayIs', { passage: readingLabel(t.reading) })}` : ''));
      const people = h('ul', { class: 'grc-people' }, open.people.map((p) => personRow(p)));
      const box = h('div', { class: 'grc-info' },
        sideHead(L('gr.info')),
        h('div', { class: 'grc-info-top' }, mark(g.name, 'big'), h('b', {}, g.name),
          g.about ? h('p', {}, g.about) : null,
          h('small', {}, L(`gr.vis.${g.visibility}`), ' · ', L('gr.nPeople', { n: open.people.length }))),
        readingCard,
        open.asking?.length ? askingCard() : null,
        prayerCard(),
        leads() ? joinCard() : null,
        leads() ? inviteCard() : null,
        h('div', { class: 'grc-info-card' }, h('span', { class: 'gr-label' }, L('gr.nPeople', { n: open.people.length })), people),
        h('div', { class: 'grc-info-acts' },
          leads() ? h('button', { type: 'button', class: 'grc-act', onclick: () => renameGroup() }, icon('edit'), L('gr.rename')) : null,
          isLeader ? h('button', { type: 'button', class: 'grc-act is-danger', onclick: () => closeGroup() }, icon('trash'), L('gr.close')) : null,
          h('button', { type: 'button', class: 'grc-act is-danger', onclick: () => leaveGroup() }, icon('logout'), L('gr.leave'))));
      fill(sideEl, box);
      if (leads() && g.reports) reportsInto(box);
    }

    /** Who waits to be let in: the leader and helpers let each one in, or not. */
    function askingCard() {
      return h('div', { class: 'grc-info-card is-asking' },
        h('span', { class: 'gr-label' }, L('gr.nAsking', { n: open.asking.length })),
        h('ul', { class: 'grc-people' }, open.asking.map((p) => h('li', { class: 'grc-person', dataset: { asking: p.id } },
          avatar(p, 'acct-avatar small'),
          h('span', {}, h('b', {}, p.name), h('small', {}, L('gr.askedWhen', { when: dates.ago(p.asked_at * 1000) }))),
          h('span', { class: 'grc-let' },
            h('button', { type: 'button', class: 'btn small', onclick: () => letIn(p, false) }, L('gr.notNow')),
            h('button', { type: 'button', class: 'btn small primary', onclick: () => letIn(p, true) }, L('gr.letIn')))))));
    }

    async function letIn(p, yes) {
      if (!await attempt(() => api.letIn(open.id, p.id, yes))) return;
      if (yes) shell.notify(L('gr.letInDone', { name: p.name }));
      const row = mine.find((g) => g.id === open.id);
      if (row) { row.asking = Math.max(0, (row.asking ?? 1) - 1); drawList(); }
      refreshGroup();
    }

    /**
     * Who may join: private (by an invite link), open (anyone, from Find a
     * group) or asking (the leader or a helper lets each one in). The leader
     * chooses; an open group shows in Find a group once the site has looked.
     */
    function joinCard() {
      const g = open.group;
      const isLeader = g.role === 'leader';
      const choose = async (visibility) => {
        if (visibility === g.visibility) return;
        const done = await attempt(() => api.change(open.id, { visibility }));
        if (!done) return;
        open.group = done.group;
        drawInfo();
      };
      const note = g.visibility === 'private' ? L('gr.visNote.private')
        : g.status === 'paused' ? L('gr.pausedNote')
          : g.listed ? L('gr.visNote.listed') : L('gr.visNote.waiting');
      return h('div', { class: 'grc-info-card' },
        h('span', { class: 'gr-label' }, L('gr.whoJoins')),
        isLeader
          ? h('div', { class: 'gr-seg', role: 'group', 'aria-label': L('gr.whoJoins') }, ['private', 'ask', 'open'].map((v) => h('button', {
            type: 'button', 'aria-pressed': String(g.visibility === v), onclick: () => choose(v),
          }, L(`gr.vis.${v}`))))
          : h('p', {}, L(`gr.vis.${g.visibility}`)),
        h('small', { class: `gr-faint${g.visibility !== 'private' && !g.listed ? ' is-waiting' : ''}` }, note));
    }

    /** The requests still open, those answered, and (leading) what the group allows. */
    function prayerCard() {
      const g = open.group;
      const list = h('div', { class: 'grc-prayers' }, h('p', { class: 'gr-faint' }, L('gr.loading')));
      const allow = (key, label, note) => h('label', { class: 'grc-allow' },
        h('input', {
          type: 'checkbox', checked: Boolean(g[key]),
          onchange: async (e) => {
            const on = e.target.checked;
            const done = await attempt(() => api.change(open.id, { [key]: on }));
            if (!done) { e.target.checked = !on; return; }
            g[key] = on;
          },
        }),
        h('span', {}, h('b', {}, label), h('small', {}, note)));
      const card = h('div', { class: 'grc-info-card' },
        h('div', { class: 'grc-info-row' }, h('span', { class: 'gr-label' }, L('gr.prayer')),
          h('button', { type: 'button', class: 'btn small', onclick: () => { asking = { private: false, nameless: false }; replyTo = null; if (narrow) toggleSide(side); drawExtra(); convEl.querySelector('.grc-input')?.focus(); } }, '🙏 ', L('gr.askPrayer'))),
        list,
        leads() ? h('details', { class: 'grc-allows' }, h('summary', {}, L('gr.prayerSettings')),
          allow('prayer_private', L('gr.allowPrivate'), L('gr.allowPrivateNote')),
          allow('prayer_nameless', L('gr.allowNameless'), L('gr.allowNamelessNote'))) : null);
      api.prayers(open.id).then(({ posts }) => {
        const newest = [...posts].reverse();
        const waiting = newest.filter((p) => !p.answered_at);
        const answered = newest.filter((p) => p.answered_at);
        const item = (p) => h('li', {},
          h('button', { type: 'button', onclick: () => { if (narrow) toggleSide(side); jumpTo(p.id); } },
            h('span', { dir: 'auto' }, p.body),
            h('small', {}, p.mine ? L('gr.you') : p.by?.name ?? L('gr.someoneAsked'), p.reactions.prayed ? ` · ${L('gr.nPrayed', { n: p.reactions.prayed })}` : '')));
        fill(list,
          waiting.length ? h('ul', { class: 'grc-prayer-list' }, waiting.slice(0, 8).map(item)) : h('p', { class: 'gr-faint' }, L('gr.noPrayers')),
          answered.length ? h('details', { class: 'grc-answered-list' }, h('summary', {}, L('gr.nAnswered', { n: answered.length })),
            h('ul', { class: 'grc-prayer-list is-answered' }, answered.slice(0, 20).map(item))) : null);
      }).catch((err) => fill(list, h('p', { class: 'gr-faint' }, err.message)));
      return card;
    }

    function personRow(p) {
      const g = open.group;
      const self = p.id === member().id;
      const actions = [];
      if (!self && g.role === 'leader') {
        if (p.role === 'member') actions.push({ id: 'helper', title: L('gr.makeHelper'), icon: 'star', run: () => setRole(p, 'helper') });
        if (p.role === 'helper') actions.push({ id: 'member', title: L('gr.makeMember'), icon: 'user', run: () => setRole(p, 'member') });
        actions.push({ id: 'leader', title: L('gr.makeLeader'), icon: 'swap', run: () => setRole(p, 'leader') });
      }
      if (!self && p.role !== 'leader' && (g.role === 'leader' || (g.role === 'helper' && p.role === 'member'))) {
        actions.push({ id: 'remove', title: L('gr.removePerson'), icon: 'trash', run: () => removePerson(p) });
      }
      const button = actions.length ? h('button', { type: 'button', class: 'grc-icon', 'aria-label': L('gr.personMenu', { name: p.name }) }, icon('more')) : null;
      button?.addEventListener('click', () => openMenu(button, actions));
      return h('li', { class: 'grc-person', dataset: { person: p.id } },
        avatar(p, 'acct-avatar small'),
        h('span', {}, h('b', {}, self ? L('gr.you') : p.name, p.role !== 'member' ? h('span', { class: `gr-tag is-${p.role}` }, L(`gr.role.${p.role}`)) : null),
          h('small', {}, p.read === true ? L('gr.readToday') : L('gr.joined', { when: dates.date(p.joined_at * 1000) }))),
        button);
    }

    function inviteCard() {
      const g = open.group;
      const live = g.invite && g.invite.until * 1000 > Date.now() ? g.invite : null;
      const link = live ? `${inviteBase()}/g/${live.code}` : null;
      const make = h('button', { type: 'button', class: 'btn small' }, icon('link'), link ? L('gr.newLink') : L('gr.makeLink'));
      make.addEventListener('click', async () => {
        if (link && !await shell.confirm({ title: L('gr.newLinkTitle'), body: L('gr.newLinkBody'), confirm: L('gr.newLink') })) return;
        const got = await attempt(() => api.invite(open.id, INVITE_DAYS));
        if (!got) return;
        g.invite = got.invite;
        drawInfo();
      });
      if (!link || !live) {
        return h('div', { class: 'grc-info-card grc-invite' },
          h('span', { class: 'gr-label' }, L('gr.invite')),
          h('button', { type: 'button', class: 'btn primary grc-invite-people', onclick: () => invitePeople() }, icon('people'), L('gr.invitePeopleDo')),
          sentInvites(),
          h('p', { class: 'gr-faint' }, L('gr.noLink')),
          h('small', { class: 'gr-faint' }, L('gr.linkNote', { days: INVITE_DAYS })),
          make);
      }
      const code = shownCode(live.code);
      const again = h('button', { type: 'button', class: 'grc-code-again', title: L('gr.newCode'), 'aria-label': L('gr.newCode') }, icon('refresh'), h('span', {}, L('gr.newCode')));
      again.addEventListener('click', async () => {
        if (!await shell.confirm({ title: L('gr.newCodeTitle'), body: L('gr.newCodeBody'), confirm: L('gr.newCode') })) return;
        again.disabled = true;
        const got = await attempt(() => api.invite(open.id, INVITE_DAYS));
        again.disabled = false;
        if (!got) return;
        g.invite = got.invite;
        drawInfo();
      });
      return h('div', { class: 'grc-info-card grc-invite' },
        h('span', { class: 'gr-label' }, L('gr.invite')),
        h('button', { type: 'button', class: 'btn primary grc-invite-people', onclick: () => invitePeople() }, icon('people'), L('gr.invitePeopleDo')),
        sentInvites(),
        // A short code, to read out or write up. A link made before codes were
        // short has none: a new link brings one (and the old link stops).
        code ? h('div', { class: 'grc-code' }, h('span', { class: 'grc-code-top' }, h('small', {}, L('gr.joinCode')), again), h('b', { class: 'grc-code-text' }, code))
          : h('div', { class: 'grc-code is-old' }, h('small', {}, L('gr.joinCode')), h('span', {}, L('gr.noCodeYet')), codeButton()),
        h('div', { class: 'grc-invite-acts' },
          h('button', { type: 'button', class: 'btn small primary', onclick: () => shareInvite(g.name, link, code) }, icon('share'), L('gr.share')),
          h('button', { type: 'button', class: 'btn small', onclick: () => showQr(g.name, link, code) }, icon('qr'), L('gr.qr')),
          h('button', { type: 'button', class: 'btn small', onclick: () => copyText(link, L('gr.copied')) }, icon('copy'), L('gr.copy'))),
        h('small', { class: 'gr-faint' }, L('gr.linkUntil', { date: dates.date(live.until * 1000) })),
        make);
    }

    /**
     * The invites sent from this group and their answers, filled in once
     * asked: waiting ones can be taken back. Addresses show partly hidden.
     */
    function sentInvites() {
      const box = h('div', { class: 'grc-sent', hidden: true });
      const gid = open.id;
      api.sentInvites(gid).then(({ invites }) => {
        if (open?.id !== gid || !invites.length) return;
        box.hidden = false;
        fill(box, h('small', { class: 'gr-faint' }, L('gr.sentTitle')), h('ul', {}, invites.map((i) => {
          const who = i.who.email ? h('span', { class: 'grc-sent-mail' }, icon('mail'), i.who.email) : h('span', {}, avatar({ name: i.who.name, avatar_url: i.who.avatar_url }, 'acct-avatar small'), i.who.name);
          const take = i.status === 'pending' || i.status === 'expired'
            ? h('button', { type: 'button', class: 'grc-sent-x', title: L('gr.takeBackInvite'), 'aria-label': L('gr.takeBackInvite'), onclick: async () => {
              if (await attempt(() => api.withdrawInvite(gid, i.id))) drawInfo();
            } }, icon('x'))
            : null;
          return h('li', { class: `is-${i.status}` }, who, h('em', {}, L(`gr.sent.${i.status}`)), take);
        })));
      }).catch(() => {});
      return box;
    }

    /**
     * Inviting people in: those the leader already shares a group with,
     * found by name and told apart by the groups in common; or an email
     * address typed whole. Nobody's address is shown, and nobody joins
     * without saying yes.
     */
    function invitePeople() {
      const gid = open.id;
      const name = open.group.name;
      let tab = 'known';
      const tabs = h('div', { class: 'gr-seg', role: 'tablist' });
      const body = h('div', { class: 'grc-people-body' });
      const close = h('button', { type: 'button', class: 'btn is-dismiss' }, L('gr.done'));
      const d = dialog('grc-people', L('gr.invitePeopleDo'),
        h('header', { class: 'grc-dialog-head' }, h('h2', {}, L('gr.inviteTo', { name }))),
        tabs, body, h('div', { class: 'gr-actions' }, close));
      // Put away by its Done or the sheet's: the info shows who was asked.
      d.onclose = () => { if (side === 'info') drawInfo(); };
      close.addEventListener('click', () => d.close());
      const paint = () => {
        fill(tabs, [['known', L('gr.peopleKnown')], ['email', L('gr.byEmail')]].map(([id, label]) => h('button', {
          type: 'button', role: 'tab', 'aria-selected': String(tab === id), 'aria-pressed': String(tab === id),
          onclick: () => { tab = id; paint(); },
        }, label)));
        if (tab === 'known') known(); else byEmail();
      };
      function known() {
        const q = h('input', { type: 'search', class: 'grc-people-q', placeholder: L('gr.peopleSearch'), 'aria-label': L('gr.peopleSearch') });
        const list = h('ul', { class: 'grc-people-list', 'aria-live': 'polite' });
        fill(body, h('p', { class: 'gr-faint' }, L('gr.peopleKnownNote')), h('label', { class: 'field-inline' }, icon('search'), q), list);
        let timer = 0;
        const load = async () => {
          const got = await attempt(() => api.known(gid, q.value.trim()));
          if (!got) return;
          if (!got.people.length) { fill(list, h('li', { class: 'grc-people-none gr-faint' }, q.value.trim() ? L('gr.peopleNone') : L('gr.peopleNoneYet'))); return; }
          fill(list, got.people.map((p) => {
            const go = h('button', { type: 'button', class: 'btn small', disabled: p.invited }, p.invited ? L('gr.invitedShort') : L('gr.inviteOne'));
            go.addEventListener('click', async () => {
              go.disabled = true;
              const done = await attempt(() => api.invitePeople(gid, [p.id]));
              if (!done) { go.disabled = false; return; }
              go.textContent = L('gr.invitedShort');
            });
            return h('li', {},
              avatar(p, 'acct-avatar small'),
              h('span', { class: 'grc-people-who' }, h('b', {}, p.name), h('small', {}, L('gr.inTogether', { groups: p.together.join(' · ') }))),
              go);
          }));
        };
        q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
        load();
        q.focus();
      }
      function byEmail() {
        const field = h('input', { type: 'email', class: 'grc-people-mail', placeholder: 'name@example.com', autocomplete: 'off', 'aria-label': L('invite.email') });
        const send = h('button', { type: 'submit', class: 'btn primary' }, icon('mail'), L('gr.sendInvite'));
        const said = h('p', { class: 'gr-result', role: 'status' });
        const form = h('form', { class: 'grc-people-form' },
          h('p', { class: 'gr-faint' }, L('gr.byEmailNote')),
          h('span', { class: 'field-inline' }, icon('mail'), field, send), said);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const email = field.value.trim();
          if (!email) return;
          send.disabled = true;
          const got = await attempt(() => api.inviteEmail(gid, email));
          send.disabled = false;
          if (!got) return;
          field.value = '';
          said.textContent = got.problem ? `${L('gr.inviteSaved', { email: got.sent })} ${got.problem}` : L('gr.inviteSent', { email: got.sent });
          said.classList.toggle('is-warn', Boolean(got.problem));
        });
        fill(body, form);
        field.focus();
      }
      paint();
    }

    /** A new link, at once, for the short code it brings; the old link stops. */
    function codeButton() {
      const go = h('button', { type: 'button', class: 'btn small primary' }, icon('key'), L('gr.getCode'));
      go.addEventListener('click', async () => {
        if (!await shell.confirm({ title: L('gr.getCodeTitle'), body: L('gr.getCodeBody'), confirm: L('gr.getCode') })) return;
        go.disabled = true;
        const got = await attempt(() => api.invite(open.id, INVITE_DAYS));
        go.disabled = false;
        if (!got) return;
        open.group.invite = got.invite;
        drawInfo();
      });
      return go;
    }

    /** KX7M-4QPA: a code of eight capitals and digits, in two halves; null for an older one. @param {string} code */
    function shownCode(code) {
      return /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? `${code.slice(0, 4)}-${code.slice(4)}` : null;
    }

    async function copyText(text, said) {
      try { await navigator.clipboard.writeText(text); shell.notify(said); } catch { shell.notify(text); }
    }

    /**
     * The device's own share sheet, to the apps people already talk in
     * (Messenger, Viber, WhatsApp); where there is none, the same words
     * copied, to paste there.
     */
    async function shareInvite(name, link, code) {
      const text = code ? L('gr.shareText', { name, code }) : L('gr.shareTextNoCode', { name });
      if (navigator.share) {
        try { await navigator.share({ title: name, text, url: link }); return; } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }
      await copyText(`${text}\n${link}`, L('gr.shareCopied'));
    }

    /**
     * The link as a QR code, large, for a phone to scan from the screen; and
     * as an image to print or send, with the group's name and the code.
     */
    function showQr(name, link, code) {
      const art = h('div', { class: 'grc-qr-art', 'aria-label': L('gr.qrAlt', { name }), role: 'img' });
      art.innerHTML = qrSvg(link, { size: 260 });
      const save = h('button', { type: 'button', class: 'btn' }, icon('download'), L('gr.qrSave'));
      save.addEventListener('click', () => {
        const canvas = qrCard(name, link, code);
        canvas.toBlob((blob) => {
          if (!blob) { shell.notify(L('err.card'), 'error'); return; }
          const url = URL.createObjectURL(blob);
          const file = `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-') || 'group'}-invite.png`;
          h('a', { href: url, download: file }).click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          shell.notify(L('msg.saved', { name: file }));
        }, 'image/png');
      });
      const done = h('button', { type: 'button', class: 'btn primary is-dismiss' }, L('gr.done'));
      const d = dialog('is-small grc-qr', L('gr.qr'),
        h('h2', {}, name),
        h('p', { class: 'gr-faint' }, L('gr.qrLede')),
        art,
        code ? h('p', { class: 'grc-qr-code' }, h('small', {}, L('gr.joinCode')), h('b', {}, code)) : null,
        h('div', { class: 'gr-actions' }, save, done));
      done.addEventListener('click', () => d.close());
      done.focus();
    }

    /** A card to print or send: the group's name, the QR code, the code, and how. */
    function qrCard(name, link, code) {
      const m = qrMatrix(link);
      const unit = 12;
      const quiet = 4;
      const qr = (m.length + quiet * 2) * unit;
      const pad = 56;
      const width = qr + pad * 2;
      const height = qr + pad * 2 + 120 + (code ? 90 : 0);
      const canvas = h('canvas', { width, height });
      const c = canvas.getContext('2d');
      const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
      c.fillStyle = '#fff';
      c.fillRect(0, 0, width, height);
      c.fillStyle = '#111';
      c.textAlign = 'center';
      c.font = `700 40px ${font}`;
      c.fillText(name, width / 2, pad + 30, width - pad * 2);
      c.font = `400 22px ${font}`;
      c.fillStyle = '#555';
      c.fillText(L('gr.qrCardLine'), width / 2, pad + 70, width - pad * 2);
      const top = pad + 100;
      c.fillStyle = '#111';
      for (let y = 0; y < m.length; y++) for (let x = 0; x < m.length; x++) if (m[y][x]) c.fillRect(pad + (x + quiet) * unit, top + (y + quiet) * unit, unit, unit);
      if (code) {
        c.font = `400 22px ${font}`;
        c.fillStyle = '#555';
        c.fillText(L('gr.qrCardCode'), width / 2, top + qr + 36);
        c.font = `700 44px ui-monospace, Menlo, Consolas, monospace`;
        c.fillStyle = '#111';
        c.fillText(code, width / 2, top + qr + 88);
      }
      return canvas;
    }

    function inviteBase() {
      return /^https?:$/.test(location.protocol) && !account.app ? location.origin : (ctx.config.publicUrl ?? '').replace(/\/$/, '');
    }

    function reportsInto(box) {
      const card = h('div', { class: 'grc-info-card is-reports' }, h('span', { class: 'gr-label' }, L('gr.reportsTitle')));
      box.insertBefore(card, box.children[2]);
      api.reports(open.id).then(({ reports }) => {
        for (const r of reports) {
          card.append(h('div', { class: 'gr-report' },
            h('p', {}, h('b', {}, r.writer ?? L('gr.someone')), ` · ${r.body}`),
            h('small', { class: 'gr-faint' }, L('gr.nReports', { n: r.reports }), ': ', r.reasons.join(' · ')),
            h('div', { class: 'gr-actions' },
              h('button', { type: 'button', class: 'btn small', onclick: async () => { if (await attempt(() => api.settle(open.id, r.post_id, 'keep'))) refreshGroup(); } }, L('gr.keep')),
              h('button', { type: 'button', class: 'btn small', title: L('gr.passOnNote'), onclick: async () => { if (await attempt(() => api.settle(open.id, r.post_id, 'pass'))) { shell.notify(L('gr.passedOn')); refreshGroup(); } } }, L('gr.passOn')),
              h('button', { type: 'button', class: 'btn small danger', onclick: async () => { if (await attempt(() => api.settle(open.id, r.post_id, 'remove'))) { chat.posts = chat.posts.filter((q) => q.id !== r.post_id); convEl.querySelector(`.grc-msg[data-post="${r.post_id}"]`)?.remove(); refreshGroup(); } } }, L('gr.removePost')))));
        }
      }).catch((err) => card.append(h('p', { class: 'gr-faint' }, err.message)));
    }

    /** The group's details again (people, plan, reports), the conversation left as it is. */
    async function refreshGroup() {
      const shown = await attempt(() => api.get(open.id, today(), weekDays()[0]));
      if (!shown) return;
      open.group = shown.group;
      open.people = shown.people;
      open.asking = shown.asking ?? [];
      drawTop();
      const head = convEl.querySelector('.grc-who small');
      if (head) head.textContent = `${L('gr.nPeople', { n: open.people.length })} · ${L(`gr.role.${open.group.role}`)}`;
      if (side) drawSide();
    }

    async function setRole(p, role) {
      if (role === 'leader' && !await shell.confirm({ title: L('gr.handTitle', { name: p.name }), body: L('gr.handBody'), confirm: L('gr.makeLeader') })) return;
      if (await attempt(() => api.setRole(open.id, p.id, role))) refreshGroup();
    }

    async function removePerson(p) {
      if (!await shell.confirm({ title: L('gr.removePersonTitle', { name: p.name }), body: L('gr.removePersonBody'), confirm: L('gr.removePerson'), danger: true })) return;
      if (await attempt(() => api.remove(open.id, p.id))) refreshGroup();
    }

    async function renameGroup() {
      const answer = await shell.form({
        title: L('gr.rename'), confirm: L('gr.save'),
        fields: [{ id: 'name', label: L('gr.name'), type: 'text', value: open.group.name }, { id: 'about', label: L('gr.about'), type: 'text', value: open.group.about ?? '', placeholder: L('gr.aboutPh') }],
      });
      if (!answer) return;
      if (await attempt(() => api.change(open.id, { name: answer.name, about: answer.about || null }))) { await refreshGroup(); drawConvHead(); loadList(); }
    }

    function drawConvHead() {
      const b = convEl.querySelector('.grc-who b');
      if (b) b.textContent = open.group.name;
    }

    async function leaveGroup() {
      const g = open.group;
      if (g.role === 'leader' && open.people.length > 1) { shell.notify(L('gr.handFirst'), 'error'); return; }
      if (!await shell.confirm({ title: L('gr.leaveTitle', { name: g.name }), body: g.role === 'leader' ? L('gr.leaveLastBody') : L('gr.leaveBody'), confirm: L('gr.leave'), danger: true })) return;
      if (!await attempt(() => api.leave(open.id))) return;
      await account.refresh();
      open = null; side = null;
      clearInterval(poller);
      await loadList();
      drawNoGroup();
    }

    async function closeGroup() {
      const g = open.group;
      if (!await shell.confirm({ title: L('gr.closeAsk', { name: g.name }), body: L('gr.closeNote'), confirm: L('gr.close'), danger: true })) return;
      if (!await attempt(() => api.close(open.id))) return;
      await account.refresh();
      open = null; side = null;
      clearInterval(poller);
      await loadList();
      drawNoGroup();
    }

    // ------------------------------------------------------------ dialogs, drawn over the page

    /**
     * A dialog: a box over the page, or on a phone the shell's sheet, with
     * its head (the title in the middle, Done at the side) in place of the
     * box's own heading and Cancel. A dialog opened from another stands in
     * front of it, and the one under comes back when it is put away.
     * @returns {{ box: HTMLElement, close(): void, onclose: null | (() => void) }}
     */
    function dialog(className, label, ...content) {
      const box = h('div', { class: `grc-dialog ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, ...content);
      if (shell.phone?.on) return sheetDialog(box, className, label);
      const veil = h('div', { class: 'grc-veil' }, box);
      const d = {
        box,
        onclose: null,
        close: () => { veil.remove(); document.removeEventListener('keydown', onKey, true); d.onclose?.(); },
      };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); d.close(); } };
      veil.addEventListener('pointerdown', (e) => { if (e.target === veil) d.close(); });
      document.addEventListener('keydown', onKey, true);
      root.append(veil);
      return d;
    }

    /** The dialogs open as the phone's sheet, the last in front. */
    const sheets = [];

    function sheetDialog(box, className, label) {
      box.removeAttribute('role');
      box.removeAttribute('aria-modal');
      box.classList.add('is-sheet');
      // The box's heading is the sheet's title.
      const heading = box.querySelector('h2');
      const title = heading?.textContent || label;
      if (heading) heading.hidden = true;
      const tall = /\b(is-picker|grc-people|is-readings)\b/.test(className);
      const d = { box, onclose: null, shut: false, covered: false };
      const show = (one) => shell.phone.openSheet(one.title, [one.box], { tall: one.tall, closed: () => gone(one) });
      Object.assign(d, { title, tall });
      function gone(one) {
        // Another dialog came in front of it: it waits underneath.
        if (one.covered) return;
        one.shut = true;
        sheets.splice(sheets.indexOf(one), 1);
        one.onclose?.();
        const under = sheets.at(-1);
        if (under) setTimeout(() => { if (!under.shut && sheets.at(-1) === under) { under.covered = false; show(under); } }, 0);
      }
      d.close = () => {
        if (d.shut) return;
        if (sheets.at(-1) === d) { shell.phone.closeSheet(); return; }
        // Put away from underneath (a step finished in front of it).
        d.shut = true;
        sheets.splice(sheets.indexOf(d), 1);
        d.onclose?.();
      };
      const front = sheets.at(-1);
      if (front) front.covered = true;
      sheets.push(d);
      show(d);
      return d;
    }

    function newGroup() {
      const name = h('input', { type: 'text', maxlength: 60, placeholder: L('gr.namePh'), 'aria-label': L('gr.name') });
      const about = h('textarea', { rows: 2, maxlength: 500, placeholder: L('gr.aboutPh'), 'aria-label': L('gr.about') });
      const result = h('p', { class: 'gr-result', role: 'alert' });
      const create = h('button', { type: 'submit', class: 'btn primary' }, L('gr.create'));
      const form = h('form', { class: 'grc-form' }, h('h2', {}, L('gr.newGroup')), name, about, h('small', { class: 'gr-faint' }, L('gr.privateNote')), result,
        h('div', { class: 'gr-actions' }, h('button', { type: 'button', class: 'btn is-dismiss', onclick: () => d.close() }, L('cmd.cancel')), create));
      const d = dialog('is-small', L('gr.newGroup'), form);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!name.value.trim()) { result.textContent = L('gr.nameFirst'); name.focus(); return; }
        create.disabled = true;
        const made = await attempt(() => api.start({ name: name.value, ...(about.value.trim() ? { about: about.value } : {}) }));
        create.disabled = false;
        if (!made) return;
        d.close();
        await loadList();
        openGroup(made.id);
      });
      requestAnimationFrame(() => name.focus());
    }

    /**
     * A passage, chosen: a book, a chapter, the whole of it or some verses.
     * Typed as well: "John 3:1-21" goes straight to the reading.
     */
    function pickReading({ title, done }) {
      let book = open?.group.plan?.kind === 'list' ? open.group.plan.readings.at(-1)?.book ?? 43 : state.get().book ?? 43;
      let chapter = 1;
      let some = false;
      const bookSel = h('select', { 'aria-label': L('gr.book') }, category.books.map((b) => h('option', { value: b.id }, shell.workspace.bookName(b.id))));
      const chapters = h('div', { class: 'grc-chapters', role: 'group', 'aria-label': L('gr.chapter') });
      const whole = h('div', { class: 'gr-seg' });
      const from = h('input', { type: 'number', min: 1, value: 1, 'aria-label': L('gr.fromVerse') });
      const to = h('input', { type: 'number', min: 1, 'aria-label': L('gr.toVerse') });
      const span = h('div', { class: 'grc-span' }, from, h('span', {}, L('gr.to')), to, h('small', { class: 'gr-faint' }));
      const typed = h('input', { type: 'text', placeholder: L('gr.typePassage'), 'aria-label': L('gr.typePassage') });
      const add = h('button', { type: 'button', class: 'btn primary' });
      const versesIn = () => category.books.find((b) => b.id === book)?.verses?.[chapter - 1] ?? 200;
      const current = () => some ? { book, chapter, verse: Math.max(1, Number(from.value) || 1), toVerse: Math.max(Number(from.value) || 1, Number(to.value) || versesIn()) } : { book, chapter };
      function draw() {
        bookSel.value = String(book);
        const count = category.books.find((b) => b.id === book)?.chapters ?? 1;
        fill(chapters, Array.from({ length: count }, (_, i) => h('button', {
          type: 'button', 'aria-pressed': String(chapter === i + 1), onclick: () => { chapter = i + 1; to.value = String(versesIn()); draw(); },
        }, String(i + 1))));
        fill(whole, [false, true].map((v) => h('button', { type: 'button', 'aria-pressed': String(some === v), onclick: () => { some = v; draw(); } }, v ? L('gr.someVerses') : L('gr.wholeChapter'))));
        span.hidden = !some;
        if (!to.value) to.value = String(versesIn());
        span.querySelector('small').textContent = L('gr.ofVerses', { n: versesIn() });
        add.textContent = L('gr.addThis', { passage: readingLabel(current()) });
      }
      bookSel.addEventListener('change', () => { book = Number(bookSel.value); chapter = 1; to.value = ''; draw(); });
      from.addEventListener('input', draw);
      to.addEventListener('input', draw);
      typed.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const r = parseTyped(typed.value);
        if (!r) { shell.notify(L('gr.notAPassage'), 'error'); return; }
        d.close(); done(r);
      });
      add.addEventListener('click', () => {
        const r = current();
        const wrong = checkReading(r);
        if (wrong) { shell.notify(wrong, 'error'); return; }
        d.close(); done(r);
      });
      const d = dialog('is-picker', title, h('h2', {}, title), typed, bookSel, h('span', { class: 'gr-label' }, L('gr.chapter')), chapters, whole, span,
        h('div', { class: 'gr-actions' }, h('button', { type: 'button', class: 'btn is-dismiss', onclick: () => d.close() }, L('cmd.cancel')), add));
      draw();
      requestAnimationFrame(() => typed.focus());
    }

    /** "John 3", "John 3:1-21", "Ruth 1-4", in any language the app names books in. */
    function parseTyped(text) {
      const m = /^\s*(.+?)\s+(\d+)(?:\s*[-–]\s*(\d+)|:(\d+)(?:\s*[-–]\s*(\d+))?)?\s*$/.exec(text);
      if (!m) return null;
      const name = m[1].toLocaleLowerCase();
      const b = category.books.find((x) => shell.workspace.bookName(x.id).toLocaleLowerCase() === name || shell.workspace.bookName(x.id).toLocaleLowerCase().startsWith(name));
      if (!b) return null;
      const r = { book: b.id, chapter: Number(m[2]) };
      if (m[3]) r.toChapter = Number(m[3]);
      if (m[4]) { r.verse = Number(m[4]); r.toVerse = Number(m[5] ?? m[4]); }
      return checkReading(r) ? null : r;
    }

    /**
     * What the group reads: a list of readings of any size, one each day
     * from today unless More options says otherwise.
     */
    function readingsEditor() {
      const plan = open.group.plan;
      let readings = plan?.kind === 'list' ? plan.readings.map((r) => ({ ...r })) : [];
      let ready = plan?.kind === 'ready' ? plan.id : null;
      const old = plan && plan.kind !== 'list' && plan.kind !== 'ready';
      const start = h('input', { type: 'date', value: plan?.kind === 'list' && plan.start > today() ? plan.start : today(), 'aria-label': L('gr.startOn') });
      const every = h('select', { 'aria-label': L('gr.every') }, [1, 2, 3, 7].map((n) => h('option', { value: n, selected: (plan?.every ?? 1) === n }, L('gr.everyN', { n }))));
      let rest = new Set(plan?.kind === 'list' ? plan.rest ?? [] : []);
      const restRow = h('div', { class: 'gr-days' });
      const listEl2 = h('ol', { class: 'grc-readings' });
      const note = h('p', { class: 'gr-faint' });
      const planOf = () => (ready
        ? { kind: 'ready', id: ready, start: start.value }
        : readings.length ? { kind: 'list', readings, start: start.value, ...(Number(every.value) > 1 ? { every: Number(every.value) } : {}), ...(rest.size ? { rest: [...rest] } : {}) } : null);
      function draw() {
        const p = planOf();
        if (ready) {
          fill(listEl2, h('li', { class: 'is-ready' }, h('b', {}, L(`plan.${ready}`)), h('button', { type: 'button', class: 'grc-icon', 'aria-label': L('gr.removeReading'), onclick: () => { ready = null; draw(); } }, icon('x'))));
        } else {
          const days = p && !checkPlan(p) ? readingDates(p) : [];
          fill(listEl2, readings.map((r, i) => h('li', {},
            h('small', {}, days[i] ? (days[i] === today() ? L('gr.today') : shortDate(days[i])) : ''),
            h('b', {}, readingLabel(r)),
            h('span', { class: 'grc-move' },
              h('button', { type: 'button', class: 'grc-icon', disabled: i === 0, 'aria-label': L('gr.moveUp'), onclick: () => { [readings[i - 1], readings[i]] = [readings[i], readings[i - 1]]; draw(); } }, icon('arrow-up')),
              h('button', { type: 'button', class: 'grc-icon', disabled: i === readings.length - 1, 'aria-label': L('gr.moveDown'), onclick: () => { [readings[i + 1], readings[i]] = [readings[i], readings[i + 1]]; draw(); } }, icon('arrow-down')),
              h('button', { type: 'button', class: 'grc-icon', 'aria-label': L('gr.removeReading'), onclick: () => { readings.splice(i, 1); draw(); } }, icon('x'))))));
        }
        note.textContent = old ? L('gr.oldPlan') : !p ? L('gr.noReadings') : '';
        fill(restRow, [1, 2, 3, 4, 5, 6, 0].map((d) => h('button', {
          type: 'button', 'aria-pressed': String(!rest.has(d)), title: dates.weekday(Date.UTC(2026, 10, 1 + d)),
          onclick: () => { if (rest.has(d)) rest.delete(d); else if (rest.size < 5) rest.add(d); draw(); },
        }, dates.weekday(Date.UTC(2026, 10, 1 + d)).slice(0, 2))));
      }
      start.addEventListener('change', draw);
      every.addEventListener('change', draw);
      const fills = h('div', { class: 'grc-fills' },
        h('button', { type: 'button', class: 'btn small', onclick: () => pickReading({ title: L('gr.addReading'), done: (r) => { ready = null; readings.push(r); draw(); } }) }, icon('plus'), L('gr.addReading')),
        h('button', { type: 'button', class: 'btn small', onclick: () => bookADay() }, icon('book'), L('gr.bookADay')),
        readyMenu(),
        h('button', { type: 'button', class: 'btn small', onclick: () => pickReading({ title: L('gr.readNow'), done: (r) => { ready = null; readings = [r]; start.value = today(); draw(); } }) }, L('gr.readNow')));
      function readyMenu() {
        const b = h('button', { type: 'button', class: 'btn small' }, icon('calendar'), L('gr.useReadyPlan'), icon('chev'));
        b.addEventListener('click', () => openMenu(b, PLANS.map((p) => ({ id: p.id, title: L(`plan.${p.id}`), run: () => { ready = p.id; readings = []; draw(); } }))));
        return b;
      }
      function bookADay() {
        const sel = h('select', {}, category.books.map((b) => h('option', { value: b.id }, shell.workspace.bookName(b.id))));
        const go = h('button', { type: 'button', class: 'btn primary' }, L('gr.add'));
        const inner = dialog('is-small', L('gr.bookADay'), h('h2', {}, L('gr.bookADay')), sel, h('p', { class: 'gr-faint' }, L('gr.bookADayNote')),
          h('div', { class: 'gr-actions' }, h('button', { type: 'button', class: 'btn is-dismiss', onclick: () => inner.close() }, L('cmd.cancel')), go));
        go.addEventListener('click', () => {
          const b = category.books.find((x) => x.id === Number(sel.value));
          ready = null;
          readings.push(...Array.from({ length: b.chapters }, (_, i) => ({ book: b.id, chapter: i + 1 })));
          inner.close();
          draw();
        });
      }
      const save = h('button', { type: 'button', class: 'btn primary' }, L('gr.save'));
      save.addEventListener('click', async () => {
        const p = planOf();
        const wrong = p ? checkPlan(p) : null;
        if (wrong) { shell.notify(wrong, 'error'); return; }
        if (old && !p) { d.close(); return; }
        save.disabled = true;
        const done = await attempt(() => api.change(open.id, { plan: p }));
        save.disabled = false;
        if (!done) return;
        d.close();
        await refreshGroup();
        drawList();
        if (!chat.posts.length) drawConv();
      });
      const more = h('details', { class: 'grc-more' },
        h('summary', {}, L('gr.moreOptions')),
        h('label', { class: 'gr-field' }, h('span', {}, L('gr.startOn')), start),
        h('label', { class: 'gr-field' }, h('span', {}, L('gr.every')), every),
        h('div', { class: 'gr-field' }, h('span', {}, L('gr.readingDays')), restRow, h('small', { class: 'gr-faint' }, L('gr.restNote'))));
      const d = dialog('is-readings', L('gr.whatReads', { name: open.group.name }),
        h('header', { class: 'grc-dialog-head' }, h('h2', {}, L('gr.whatReads', { name: open.group.name })),
          h('span', { class: 'gr-actions' }, h('button', { type: 'button', class: 'btn is-dismiss', onclick: () => d.close() }, L('cmd.cancel')), save)),
        fills, note, listEl2, more);
      draw();
    }

    function shortDate(iso) {
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
    }

    // ------------------------------------------------------------ an invite

    async function showInvite(code) {
      fill(root, h('div', { class: 'grc-join' }, h('p', { class: 'gr-faint' }, L('gr.loading'))));
      const box = root.firstChild;
      try {
        const { group } = await api.invited(code);
        const join = h('button', { type: 'button', class: 'btn primary' }, group.member ? L('gr.openGroup') : L('gr.join'));
        join.addEventListener('click', async () => {
          join.disabled = true;
          const done = group.member ? { id: group.id } : await attempt(() => api.join(code));
          join.disabled = false;
          if (!done) return;
          invite = null;
          if (!account.app) history.replaceState(null, '', '/');
          await account.refresh();
          fill(root, ...parts);
          await loadList();
          openGroup(done.id);
        });
        fill(box, mark(group.name, 'big'), h('h1', {}, group.name),
          h('p', { class: 'gr-faint' }, [L('gr.nPeople', { n: group.people }), group.leader ? L('gr.ledBy', { name: group.leader }) : null].filter(Boolean).join(' · ')),
          group.about ? h('p', { class: 'gr-about' }, group.about) : null, join, h('p', { class: 'gr-faint' }, L('gr.joinNote')));
      } catch (err) {
        fill(box, h('h1', {}, L('doc.groups')), h('p', {}, err.message),
          h('button', { type: 'button', class: 'btn', onclick: () => { invite = null; if (!account.app) history.replaceState(null, '', '/'); start(); } }, L('gr.myGroups')));
      }
    }

    /** An invite that came by email: the group, who asks, Join or No thanks. */
    async function showLinkInvite(token) {
      fill(root, h('div', { class: 'grc-join' }, h('p', { class: 'gr-faint' }, L('gr.loading'))));
      const box = root.firstChild;
      const done = async () => {
        linkInvite = null;
        if (!account.app) history.replaceState(null, '', '/?doc=groups');
        await account.refresh();
        fill(root, ...parts);
      };
      try {
        const { invite: i } = await api.linkInvite(token);
        if (i.group.member || i.state !== 'pending') {
          fill(box, mark(i.group.name, 'big'), h('h1', {}, i.group.name),
            h('p', {}, i.group.member ? L('gr.inAlready') : i.state === 'expired' ? L('gr.inviteRanOut') : L('gr.inviteAnswered')),
            h('button', { type: 'button', class: 'btn primary', onclick: async () => { await done(); if (i.group.member) { await loadList(); openGroup(i.group.id); } else start(); } },
              i.group.member ? L('gr.openGroup') : L('gr.myGroups')));
          return;
        }
        const join = h('button', { type: 'button', class: 'btn primary' }, L('gr.join'));
        const no = h('button', { type: 'button', class: 'btn' }, L('gr.noThanks'));
        const answer = async (yes) => {
          join.disabled = no.disabled = true;
          const got = await attempt(() => api.answerLink(token, yes));
          join.disabled = no.disabled = false;
          if (!got) return;
          await done();
          await loadList();
          if (yes && got.id) openGroup(got.id); else start();
        };
        join.addEventListener('click', () => answer(true));
        no.addEventListener('click', () => answer(false));
        fill(box, mark(i.group.name, 'big'), h('h1', {}, i.group.name),
          h('p', { class: 'gr-faint' }, [L('gr.nPeople', { n: i.group.people }), i.by ? L('gr.invitesYou', { name: i.by.name }) : null].filter(Boolean).join(' · ')),
          i.group.about ? h('p', { class: 'gr-about' }, i.group.about) : null,
          h('div', { class: 'gr-actions' }, no, join),
          h('p', { class: 'gr-faint' }, L('gr.joinNote')));
      } catch (err) {
        fill(box, h('h1', {}, L('doc.groups')), h('p', {}, err.message),
          h('button', { type: 'button', class: 'btn', onclick: async () => { await done(); start(); } }, L('gr.myGroups')));
      }
    }

    // ------------------------------------------------------------ a verse from the reading

    async function share(here) {
      const words = await wordsOf(here.book, here.chapter, here.verse, here.to ?? null);
      if (!words) { shell.notify(L('gr.openVerseFirst'), 'error'); return; }
      attached = { book: here.book, chapter: here.chapter, verse: here.verse, to: here.to ?? null, ...words };
      const got = await attempt(() => api.mine(today()));
      if (!got) return;
      mine = got.groups;
      canStart = got.start;
      shell.openDoc('groups');
      if (mine.length === 1) { await openGroup(mine[0].id); return; }
      if (open) { drawExtra(); return; }
      drawList();
      fill(convEl, empty(L('gr.chooseFor', { ref: shell.workspace.refLabel(here.book, here.chapter, here.verse, here.to ?? null) })));
      layout();
    }
  },
};
