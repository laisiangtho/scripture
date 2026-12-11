/**
 * Contact: feedback, questions, problems and translations wished for, sent
 * to the Inbox in the Workspace (worker/routes/messages.js); ideas and bugs
 * pointed to GitHub, where they are followed in the open. There is no email
 * address to write to: a reply goes to the address left here, if any, or,
 * signed in, to Account → Messages in the app.
 *
 *   doc `contact`      the page; on the website also at /contact, which the
 *                      store listings give as the support address
 *   command `contact`  opens it
 *
 * First the kinds, a row each; once one is chosen, the form (or, for
 * GitHub, the way there). The form has a field people never see; anything
 * that fills it is taken for a script, and the message is not kept.
 *
 * The page needs the site: a build with none (`account.available` false)
 * gets no page and no command.
 */
import { h, fill } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L, currentLocale } from '../../shell/i18n.js';

const ISSUES = 'https://github.com/laisiangtho/scripture/issues';
/** What is sent, as the Worker knows it, and GitHub for what is better public. */
const KINDS = Object.freeze([
  { id: 'feedback', icon: 'spark' },
  { id: 'question', icon: 'help' },
  { id: 'problem', icon: 'alert' },
  { id: 'translation', icon: 'library' },
  { id: 'github', icon: 'code' },
]);

export default {
  id: 'contact',
  setup(ctx) {
    const { account, registry, shell } = ctx;
    if (!account) return;
    let registered = false;
    let page = null;
    /** The kind chosen, while the page is open. */
    let kind = null;
    /** What was sent last, said in place of the form. */
    let sent = null;

    const register = () => {
      if (registered || !account.available) return;
      registered = true;
      registry.doc({
        id: 'contact',
        title: L('doc.contact'),
        icon: 'mail',
        mount(el) {
          page = el;
          kind = null; sent = null;
          paint();
          const off = account.onChange(() => paint());
          return () => { off(); page = null; };
        },
      });
      registry.command({ id: 'contact', title: L('doc.contact'), icon: 'mail', opens: 'contact', run: () => shell.openDoc('contact') });
      shell.refreshCommands();
      // The website's /contact: the page, at once.
      if (!account.app && window.location.pathname === '/contact') shell.whenReady(() => shell.openDoc('contact'));
    };
    account.onChange(register);
    register();

    function paint() {
      if (!page) return;
      const chosen = KINDS.find((k) => k.id === kind);
      fill(page, h('section', { class: 'doc contact' },
        h('h1', {}, L('doc.contact')),
        sent ? done() : chosen ? form(chosen) : choose()));
    }

    /** "What is it about?": the kinds, a row each. */
    function choose() {
      return h('div', { class: 'contact-choose' },
        h('p', { class: 'contact-lead' }, L('contact.lead')),
        h('ul', { class: 'contact-kinds' }, KINDS.map((k) => h('li', {},
          h('button', { type: 'button', 'data-kind': k.id, onclick: () => { kind = k.id; paint(); page?.querySelector('textarea')?.focus({ preventScroll: true }); } },
            h('span', { class: 'contact-ic' }, icon(k.icon)),
            h('span', { class: 'contact-kind-text' }, h('b', {}, L(`contact.kind.${k.id}`)), h('small', {}, L(`contact.line.${k.id}`))),
            icon('chev'))))));
    }

    function head(k) {
      return h('header', { class: 'contact-head' },
        h('h2', {}, L(`contact.kind.${k.id}`)),
        h('button', { type: 'button', class: 'btn small', onclick: () => { kind = null; paint(); } }, L('contact.change')),
        h('p', { class: 'contact-lead' }, L(`contact.lead.${k.id}`)));
    }

    function form(k) {
      if (k.id === 'github') {
        return h('div', { class: 'contact-card' }, head(k),
          h('a', { class: 'btn primary', href: ISSUES, target: '_blank', rel: 'noopener' }, L('contact.openIssues')),
          h('p', { class: 'acct-note' }, L('contact.githubNote')));
      }
      if (!account.contactOpen) return h('div', { class: 'contact-card' }, head(k), h('p', { class: 'contact-closed' }, L('contact.closed')));
      const member = account.member;
      const body = h('textarea', { name: 'body', rows: 7, maxlength: 4000, required: true });
      const reply = member ? null : h('input', { type: 'email', name: 'reply_to', autocomplete: 'email', inputmode: 'email', maxlength: 254 });
      // People never see this field; scripts that fill every field do.
      const trap = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off' });
      const send = h('button', { type: 'submit', class: 'btn primary' }, L('contact.send'));
      const result = h('p', { class: 'contact-result', role: 'alert' });
      const el = h('form', { class: 'contact-card contact-form', novalidate: true },
        head(k),
        h('label', { class: 'contact-field' }, h('span', {}, L('contact.message')), body),
        reply
          ? h('label', { class: 'contact-field' },
            h('span', {}, L('contact.email'), h('small', {}, ` · ${L('contact.optional')}`)),
            reply,
            h('small', { class: 'acct-note' }, L('contact.emailUse')))
          : h('p', { class: 'acct-note' }, L('contact.answerInApp', { name: member.name })),
        h('div', { class: 'contact-trap', 'aria-hidden': 'true' }, h('label', {}, 'Website', trap)),
        h('div', { class: 'contact-actions' }, send, h('span', { class: 'acct-note' }, L('contact.readBy'))),
        result);
      el.addEventListener('submit', async (e) => {
        e.preventDefault();
        result.textContent = '';
        if (!body.value.trim()) { result.textContent = L('contact.writeFirst'); body.focus(); return; }
        if (reply && reply.value.trim() && !reply.checkValidity()) { result.textContent = L('contact.badEmail'); reply.focus(); return; }
        send.disabled = true;
        try {
          await account.sendMessage({
            kind: k.id,
            body: body.value,
            ...(reply?.value.trim() ? { reply_to: reply.value.trim() } : {}),
            lang: currentLocale(),
            website: trap.value,
          });
          sent = { signedIn: Boolean(member), address: reply?.value.trim() ?? '' };
          paint();
        } catch (err) {
          send.disabled = false;
          result.textContent = err.message;
        }
      });
      return el;
    }

    function done() {
      const said = sent.signedIn ? L('contact.doneMember') : sent.address ? L('contact.doneEmail', { email: sent.address }) : L('contact.doneVisitor');
      return h('div', { class: 'contact-card contact-done', role: 'status' },
        h('div', { class: 'contact-ok', 'aria-hidden': 'true' }, icon('check')),
        h('h2', {}, L('contact.thanks')),
        h('p', { class: 'contact-lead' }, said),
        h('button', { type: 'button', class: 'btn', onclick: () => { sent = null; kind = null; paint(); } }, L('contact.another')));
    }
  },
};
