/**
 * What a push says, in the language of the device it goes to (given when it
 * subscribed). The app's own list draws its words from the app's strings;
 * a push is drawn before the app is open, so the Worker carries these few.
 */
const TEXT = {
  en: {
    reply: ['{name} replied', '{body}'],
    prayed: ['{name} prayed for your request|{n} are praying for your request', '{body}'],
    asked: ['{name} asks to join {group}', ''],
    let_in: ['You are in {group}', 'Say hello, and read with the others.'],
    invited: ['{name} invites you to {group}', 'Open Groups to join, or say no thanks.'],
    'correction.accepted': ['Your correction was accepted', '{note}'],
    'correction.declined': ['Your correction was not taken', '{note}'],
    listed: ['{group} is in Find a group', 'People can find it and join.'],
    paused: ['{group} is paused', '{note}'],
    reminder: ['Today’s reading', 'With {groups}'],
  },
  nb: {
    reply: ['{name} svarte', '{body}'],
    prayed: ['{name} ba for bønneemnet ditt|{n} ber for bønneemnet ditt', '{body}'],
    asked: ['{name} vil bli med i {group}', ''],
    let_in: ['Du er med i {group}', 'Si hei, og les sammen med de andre.'],
    invited: ['{name} inviterer deg til {group}', 'Åpne Grupper for å bli med, eller si nei takk.'],
    'correction.accepted': ['Rettelsen din er godtatt', '{note}'],
    'correction.declined': ['Rettelsen din ble ikke tatt med', '{note}'],
    listed: ['{group} vises i Finn en gruppe', 'Folk kan finne den og bli med.'],
    paused: ['{group} er satt på pause', '{note}'],
    reminder: ['Dagens lesning', 'Med {groups}'],
  },
  ctd: {
    reply: ['{name} in hong dawng', '{body}'],
    prayed: ['{name} in na ngetna adingin thungen|Mi {n} in na ngetna adingin thungen', '{body}'],
    asked: ['{name} in {group} ah kihel ding ngen', ''],
    let_in: ['{group} ah na kihel zo', 'Lungdam kammal gen inla, a dang te tawh sim khawm in.'],
    invited: ['{name} in {group} ah nang hong sap hi', 'Kihel nadingin Group hong in, ahih kei leh nial in.'],
    'correction.accepted': ['Na khelna kisang', '{note}'],
    'correction.declined': ['Na khelna kisang lo', '{note}'],
    listed: ['{group} Kipawlna zong na ah kilang', 'Mite in a zong thei a, kihel thei uh hi.'],
    paused: ['{group} kitawlngak', '{note}'],
    reminder: ['Tuni simding', '{groups} tawh'],
  },
  my: {
    reply: ['{name} ပြန်စာရေးသည်', '{body}'],
    prayed: ['{name} သင့်အတွက် ဆုတောင်းပေးသည်', '{body}'],
    asked: ['{name} သည် {group} သို့ ဝင်ခွင့်တောင်းသည်', ''],
    let_in: ['{group} သို့ ဝင်ရောက်ပြီးပါပြီ', 'နှုတ်ဆက်ပြီး အတူဖတ်ပါ။'],
    invited: ['{name} က {group} သို့ သင့်ကို ဖိတ်သည်', 'ဝင်ရန် အုပ်စုများကိုဖွင့်ပါ သို့မဟုတ် ငြင်းပါ။'],
    'correction.accepted': ['သင့်ပြင်ဆင်ချက် လက်ခံခံရသည်', '{note}'],
    'correction.declined': ['သင့်ပြင်ဆင်ချက် မယူပါ', '{note}'],
    listed: ['{group} ကို အဖွဲ့ရှာရန်တွင် ပြသည်', 'လူများ ရှာ၍ ဝင်နိုင်သည်။'],
    paused: ['{group} ကို ရပ်ထားသည်', '{note}'],
    reminder: ['ယနေ့ဖတ်စရာ', '{groups} နှင့်အတူ'],
  },
};

/**
 * @param {string|null|undefined} lang @param {string} key @param {Record<string, string|number>} vars
 * @returns {{ title: string, body: string }}
 */
export function pushText(lang, key, vars) {
  const set = TEXT[String(lang ?? '').split('-')[0]] ?? TEXT.en;
  const [title, body] = set[key] ?? TEXT.en[key];
  const fillIn = (text) => {
    let out = text;
    if (out.includes('|')) { const [one, other] = out.split('|'); out = Number(vars.n ?? 1) === 1 ? one : other; }
    return out.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')).trim();
  };
  return { title: fillIn(title), body: fillIn(body).slice(0, 200) };
}
