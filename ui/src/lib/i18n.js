// i18n for the TalkTeach UI (roadmap #36).
//
// Every sentence the UI shows lives here under a key, and screens use `$t('key')`, so the
// app can be translated without touching a screen. See docs/architecture/I18N.md.
import { writable, derived } from 'svelte/store';

// The English base catalog. Add a language by adding another map — missing keys
// fall back to English, so a partial translation never blanks the UI.
const EN = {
  // App chrome
  'app.arena': '🏆 Arena',
  'app.wizard': '🎓 Teach your own',
  'app.sections': 'Sections',
  'app.steps': 'Steps',
  'app.advanced': 'Advanced',
  'app.language': 'Language',
  'app.help': 'Help and settings',
  'app.connecting': 'Getting everything ready…',
  'app.connecting_hint': 'The helper program is starting. This can take a few seconds.',
  'app.still_connecting':
    'This is taking longer than usual. If it stays like this, please close TalkTeach and open it again.',
  'app.lost': "I can't reach the helper program right now. Your work is safe; I'll keep trying.",

  'step.record': 'Record',
  'step.check': 'Check',
  'step.teach': 'Teach',
  'step.try': 'Try',

  // Help and settings
  'help.title': 'Help and settings',
  'help.look': 'Colours',
  'help.auto': 'Same as my computer',
  'help.light': 'Light',
  'help.dark': 'Dark',
  'help.advanced': 'Show technical details (Advanced)',
  'help.stuck': 'Stuck on something?',
  'help.stuck_text':
    'You can save a help file with logs and system details to share with someone you trust. Nothing is sent anywhere by itself.',
  'help.save': 'Save a help file',
  'help.saved': 'Help file saved.',
  'help.thanks': 'Thanks to',
  'help.close': 'Close',

  // Screen 0: New project
  'newproject.title': 'What should we teach?',
  'newproject.subtitle': 'Give your project a name. You can change it later.',
  'newproject.name_placeholder': 'Like: My Robot Friend',
  'newproject.name_label': 'Project name',
  'newproject.figure_out': 'Let it figure out the language by itself',
  'newproject.pick_language': 'Pick a language',
  'newproject.search_more': '…or search every language',
  'newproject.search_placeholder': 'Type a language, like “Polish”',
  'newproject.search_none': "I don't know that language name yet. Try its English name.",
  'newproject.teaching_in': 'Teaching in:',
  'newproject.starting': 'Starting…',
  'newproject.go': "Let's go! ▶",
  'newproject.import': '📁 Import a folder of recordings instead',
  'newproject.importing': 'Importing…',
  'newproject.imported_name': 'Imported project',
  'newproject.imported': 'Imported {n} recording(s).',
  'newproject.imported_some': 'Imported {n} recording(s). {skipped} could not be used:',
  'newproject.welcome_back': 'Welcome back!',
  'newproject.earlier': '“{name}” has {n} recording(s).',
  'newproject.continue': 'Continue “{name}” ▶',
  'newproject.or_new': 'Or set it up again',
  'newproject.keeps': 'Your {n} earlier recording(s) stay and will be used too.',

  // Pre-flight
  'preflight.title': 'Is everything ready?',
  'preflight.subtitle': "Let's make sure your computer is set up before we record.",
  'preflight.checking': 'Checking your computer…',
  'preflight.error_hint': 'You can still carry on.',
  'preflight.ready': "You're ready!",
  'preflight.fix': 'A few things to know first',
  'preflight.recheck': '🔄 Check again',
  'preflight.go': "Let's record! ▶",
  'preflight.continue': 'Continue anyway ▶',
  'preflight.ok': 'Good',
  'preflight.warn': 'Note',
  'preflight.fail': 'Needs attention',

  // Microphone
  'mic.start': 'Start recording',
  'mic.stop': 'Stop recording',
  'mic.press': 'Press to talk',
  'mic.listening': 'Listening… press to stop',
  'mic.hearing': 'We can hear you! Press to stop',
  'mic.time': '{s} of {max} seconds',
  'mic.blocked':
    'The microphone is blocked. Please allow it in your system or browser settings, then try again. You can also add sound files instead.',
  'mic.missing': "I can't find a microphone. You can plug one in, or add sound files instead.",
  'mic.failed': "The microphone didn't start. Another program may be using it.",

  // Screen 1: Record
  'record.title': "Let's record!",
  'record.read_prompt': 'Press the button, read this out loud, then press again.',
  'record.another': '🔀 Another sentence',
  'record.checking': 'Checking your recording…',
  'record.checking_many': 'Checking file {i} of {n}…',
  'record.great': 'Great recording!',
  'record.unchecked': 'Saved, but not checked yet',
  'record.try_again': "Let's try that one again.",
  'record.added': '{ok} of {n} files added.',
  'record.drop': '📁 Add sound files (or drop them here)',
  'record.how_much': 'How much have we recorded?',
  'record.minutes': '{good} of {target} good minutes',
  'record.start_hint': 'Press the mic to start filling this up!',
  'record.no_mic': 'Just looking around? Practice sounds let you see how Teach works.',
  'record.practice': '🎁 Add practice sounds',
  'record.next': 'Next: Check the words ▶',
  'record.not_ready': 'Record something first, then you can check the words.',

  // Screen 2: Check
  'check.title': 'Check the words',
  'check.subtitle': 'Listen, and fix any words that are wrong. Your changes are saved as you go.',
  'check.finding': 'Finding your recordings…',
  'check.none': 'No recordings yet. You can go back and record some.',
  'check.back_record': '◀ Back to recording',
  'check.writing': 'Listening and writing it down…',
  'check.recording': 'Recording {n}',
  'check.words_for': 'Words for recording {n}',
  'check.no_words': 'Type what was said',
  'check.saving': 'Saving…',
  'check.unsaved': 'Not saved yet',
  'check.needs_words': 'Needs words',
  'check.quality': 'Sound needs a redo',
  'check.practice': 'Practice',
  'check.suggest': 'Suggest words',
  'check.remove': 'Remove',
  'check.remove_sure': 'Remove for good?',
  'check.remove_yes': 'Yes, remove',
  'check.keep': 'Keep it',
  'check.play': 'Play recording {n}',
  'check.missing': '{n} recording(s) still need words. Teach only uses recordings with words.',
  'check.only_missing': 'Show only those',
  'check.next': 'Next: Teach it! ▶',

  // Screen 3: Teach
  'teach.title': 'Teach it!',
  'teach.intro': 'The computer will learn from your recordings. This can take a while.',
  'teach.teach_btn': 'Teach it! ✨',
  'teach.teach_again': 'Teach it again',
  'teach.more_needed': 'You need a little more before Teach can start:',
  'teach.needs_words': '{n} recording(s) have no words yet, so they will not be used.',
  'teach.add_words': 'Add the words',
  'teach.record_more': 'Record more',
  'teach.practice': '🎁 Do a practice run',
  'teach.practice_hint': 'A practice run shows the steps. Nothing is really learned.',
  'teach.practice_done':
    'This was a practice run, so nothing was really learned. With your own recordings, you will see a real score here.',
  'teach.how_far': 'How far along?',
  'teach.how_smart': 'How smart is it?',
  'teach.smart': 'It gets about {n} out of 100 words right on sentences it has not seen.',
  'teach.not_yet': 'We will know after the first check.',
  'teach.stop': '⏹ Stop',
  'teach.stopping': 'Stopping at a safe point…',
  'teach.leave': 'You can leave this screen. Teaching carries on while TalkTeach is open.',
  'teach.resume': 'Carry on where it stopped ▶',
  'teach.resume_hint': 'Your last teaching stopped before the end. Its progress is saved.',
  'teach.next': 'Next: Try it! ▶',
  'teach.done': "All done! It's ready to try.",
  'teach.failed': "That didn't work this time. Your recordings are safe.",
  'teach.cancelled': 'Stopped. Progress is saved.',
  'teach.interrupted': 'Teaching was interrupted. Progress is saved.',
  'teach.warming': 'Warming up…',

  // Screen 4: Try
  'try.title': 'Try it!',
  'try.subtitle': 'Say something and see what the computer understands.',
  'try.thinking': 'Thinking…',
  'try.heard': 'It heard:',
  'try.heard_nothing': "I didn't hear any words. Try again a little closer to the microphone.",
  'try.with_yours': 'Answered by the model you taught.',
  'try.with_base':
    'Answered by the starter model, because there is no taught model yet. Teach one to hear the difference.',
  'try.copy': '📋 Copy',
  'try.copied': 'Copied ✓',
  'try.use': '🖥 Use on my computer',
  'try.preparing': 'Getting it ready…',
  'try.exported': 'Ready! You can copy this folder and use it offline:',
  'try.export_dry':
    'There is no real model to save yet. It needs your own recordings and the training pack.',
  'try.make_better': '🔁 Record more to make it better',
  'try.teach_first': 'Teach the computer first, then you can save it here.',
  'try.save_captions': '💬 Save captions',

  // Arena
  'arena.title': '🏆 Arena',
  'arena.sub':
    'Compare speech engines: pick what to test, run them on the same sentences, and see how they rank.',
  'arena.teach_link': 'Want to teach your own voice or language instead?',
  'arena.loading': 'Loading the options…',
  'arena.retry': 'Try again',
  'arena.languages': 'Languages',
  'arena.voices': 'Voices',
  'arena.voices_note': "Voices speak each language's own sentences.",
  'arena.engines': 'Engines',
  'arena.sentences': 'Sentences',
  'arena.for_training': 'For training',
  'arena.for_scoring': 'For scoring',
  'arena.unavailable': 'not installed',
  'arena.none_available':
    'Nothing can run yet: the Arena needs at least one voice and one engine. Installing the training pack adds them.',
  'arena.pick': 'Pick at least one language, one voice and one engine.',
  'arena.run': 'Run {n} combination(s)',
  'arena.stop': '⏹ Stop',
  'arena.stopping': 'Stopping…',
  'arena.starting': 'Getting the contest ready…',
  'arena.progress': '{done} of {n} done',
  'arena.brackets':
    'Engines are grouped by size, each group with its own podium, so a small model is never ranked against a large one.',
  'arena.bracket': 'Group: {name}',
  'arena.leaderboard': 'Leaderboard',
  'arena.head_to_head': 'Head-to-head',
  'arena.h2h_hint':
    'How many shared recordings the row engine heard better than the column engine.',
  'arena.h2h_need': 'Run at least two engines to compare them directly.',
  'arena.extremes': 'Easiest and hardest sentence',
  'arena.easiest': 'Easiest',
  'arena.hardest': 'Hardest',
  'arena.breakdown': 'By language and voice',
  'arena.truth':
    'WER and CER (share of words and letters that were wrong; lower is better) are the ground truth. ELO and medals are a summary on top.',
  'arena.nothing': 'No engine finished. The items marked “not installed” above may explain why.',
  'arena.no_rows': 'No finished engines yet…',

  // Advanced panels
  'adv.engine': 'Engine',
  'adv.model': 'Model',
  'adv.precision': 'Precision',
  'adv.epochs': 'Epochs',
  'adv.hardware': 'Hardware',
  'adv.why': 'Why this plan:',
  'adv.planning': 'Working out the plan…',
  'adv.curve': 'Training curve',
  'adv.curve_label': 'Loss and word error rate over training',
  'adv.best_wer': 'best WER {n}%',
  'adv.no_curve': 'This run recorded no measurements.',
  'adv.struggles': 'Where does it still struggle?',
  'adv.checking': 'Checking…',
  'adv.no_report': 'The report needs the ML pack.',
  'adv.held_out': 'Held-out accuracy: {acc}% ({wer}% WER on unseen clips)',
  'adv.simulated': 'This was a practice simulation, so there is no measured accuracy.',
  'adv.skipped': 'Skipped {n} unreadable clip(s).',
  'adv.hardest': 'Hardest clips to fix or relabel next:',
  'adv.hard_row': '“{ref}” → heard “{hyp}” ({n}% wrong)',
  'adv.confusions': 'Most common confusions:',
  'adv.export_format': 'Export format',
  'adv.scaffold': '(preview only)',
  'adv.not_here': '(needs an extra package)',
  'adv.caption_format': 'Caption format',
  'adv.decode': 'Decode controls (used next time you record)',
  'adv.beam': 'Beam size',
  'adv.hotwords': 'Hotwords',
  'adv.hotwords_hint': 'words to favour, space-separated',
  'adv.hotwords_note': 'Hotwords work with the starter model only.',
  'adv.temperature': 'Temperature',
  'adv.auto': 'auto',

  // Shared
  'common.back': '◀ Back',
  'common.saved': 'Saved ✓',
};

// A synthetic QA "pseudo-locale" generated programmatically from English: every
// value is accented and bracketed (Hello → ⟦Ħéĺĺó⟧). It is NOT a shipped
// translation — it exists so testers (and the language-switcher success check)
// can see the whole UI swap through `t()` at once, and to catch un-keyed strings
// (anything that stays plain English hasn't been migrated). Zero-maintenance: it
// tracks `en` automatically. See docs/features/I18N.md.
const ACCENTS = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', H: 'Ħ' };
function pseudo(value) {
  // Leave {placeholders} alone, or the QA locale would break them.
  const accented = value.replace(/\{\w+\}|[aeiouAEH]/g, (c) => ACCENTS[c] ?? c);
  return `⟦${accented}⟧`;
}
const QA = Object.fromEntries(Object.entries(EN).map(([k, v]) => [k, pseudo(v)]));

// String catalogs by language code. `en` is the only real one; `qa` is for development.
const CATALOGS = { en: EN, qa: QA };
const LOCALE_NAMES = { en: 'English', qa: 'Pseudo (QA)' };

export const locale = writable('en');

/**
 * Reactive translator: `$t('record.minutes', { good: 1.2, target: 30 })`.
 * Falls back to English, then to the key.
 */
export const t = derived(locale, ($locale) => (key, vars = {}) => {
  const text = CATALOGS[$locale]?.[key] ?? EN[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (whole, name) => vars[name] ?? whole);
});

/** Languages to offer. The QA locale is a developer tool, so people never see it. */
export function availableLocales(dev = import.meta.env.DEV) {
  return Object.keys(CATALOGS).filter((code) => dev || code !== 'qa');
}

export function localeName(code) {
  return LOCALE_NAMES[code] || code;
}

/** Every key, for the test that checks each one is used and defined. */
export const KEYS = Object.keys(EN);
