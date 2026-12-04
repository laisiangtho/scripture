/**
 * Tools, for admins and owners: the tool commands (shared/commands.js) as
 * forms that build the command line the Run workflow takes on GitHub, and
 * that workflow's recent runs with what each found (page.js).
 *
 *   doc `tools`      the page
 *   command `tools`  opens it
 *
 * Registered once an admin or an owner is signed in, and not before: the
 * account is asked at start (services/account.js), and a member, or a build
 * with no site, never has the page. The page writes command lines and reads
 * public runs; it can run nothing itself.
 */
import { toolsPane } from './page.js';

const MAY = new Set(['admin', 'owner']);

export default {
  id: 'tools',
  setup(ctx) {
    const { registry, shell, account } = ctx;
    if (!account) return;
    let registered = false;
    const may = () => MAY.has(account.member?.role);
    const register = () => {
      if (registered || !may()) return;
      registered = true;
      registry.doc({
        id: 'tools',
        title: 'Tools',
        icon: 'settings',
        mount(el) {
          // Signed out, or no longer an admin, since the page was opened.
          const draw = () => el.replaceChildren(may() ? toolsPane() : document.createTextNode(''));
          draw();
          return account.onChange(draw);
        },
      });
      registry.command({ id: 'tools', title: 'Tools', icon: 'settings', run: () => shell.openDoc('tools') });
      shell.refreshCommands();
    };
    account.onChange(register);
    register();
  },
};
