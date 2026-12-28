import { useI18n } from '../../lib/i18n';

/**
 * Strings of the Profile and App sections (T149). They live beside their lazily loaded page, not in
 * web/src/locales, so that the first download stays inside the N03 budget. The type makes a missing or
 * extra Bangla key a compile error.
 */
export const SETTINGS_EN = {
  tabCommandCenter: 'Command Center',
  tabOfficeOs: 'Office OS',
  profile: 'Profile',
  upload: 'Upload photo',
  uploading: 'Uploading…',
  remove: 'Remove',
  removeLabel: 'Remove photo',
  name: 'Your name',
  saved: 'Profile updated.',
  photoUnsupported: 'This picture could not be opened. Choose a JPG or PNG.',
  photoTooLarge: 'This picture is too large. Choose one under 30 MB.',

  app: 'App',
  installHint: 'Opens from its own icon.',
  installed: 'Installed',
  steps: 'How to install',
  link: 'Link for another device',
  copy: 'Copy',
  copied: 'Link copied.',
  copyFailed: 'Could not copy. Select the link and copy it.',

  bots: 'Connected bots',
  botsHint: 'What a bot in your own site cannot answer, RAR-AI answers from the notes you share with bots.',
  botsShared: 'Notes shared with bots: {count}',
  botsNotes: 'Choose notes',
  botOn: 'On',
  botOff: 'Off',
  botNotConnected: 'Not connected yet',
  botToday: 'Today {used} of {limit}',
  botLimit: 'Questions a day',
  botSaved: 'Saved.',
  botLimitWrong: 'Choose a number from 1 to {max}.',

  info: 'App information',
  version: 'Version',
  offline: 'Offline mode',
  offlineReady: 'Ready',
  offlineNotReady: 'Not ready',
  internet: 'Internet',
  online: 'Online',
  disconnected: 'Offline',
  storage: 'Data on this device',
  unknown: 'Not known',
  whatsNew: "What's new",
  check: 'Check for update',
  checking: 'Checking…',
  latest: 'You have the latest version.',
  checkFailed: 'Could not check. Look at your internet connection and try again.',
  clear: 'Clear saved app files',
  clearHint: 'Your chats, memory and settings stay safe.',
  clearAction: 'Clear & reload',
  clearOffline: 'Needs an internet connection.',
  clearConfirm: 'Clear the app files and reload?',
};

export type SettingsText = typeof SETTINGS_EN;

export const SETTINGS_BN: SettingsText = {
  tabCommandCenter: 'কমান্ড সেন্টার',
  tabOfficeOs: 'অফিস OS',
  profile: 'Profile',
  upload: 'ছবি দিন',
  uploading: 'ছবি যাচ্ছে…',
  remove: 'সরান',
  removeLabel: 'ছবি সরান',
  name: 'আপনার নাম',
  saved: 'Profile বদলানো হয়েছে।',
  photoUnsupported: 'ছবিটা খোলা যায়নি। JPG বা PNG ছবি বেছে নিন।',
  photoTooLarge: 'ছবিটা অনেক বড়। 30 MB-এর ছোট ছবি বেছে নিন।',

  app: 'App',
  installHint: 'নিজের icon থেকে খুলবে।',
  installed: 'Install করা আছে',
  steps: 'Install-এর ধাপ',
  link: 'অন্য device-এর জন্য link',
  copy: 'Copy করুন',
  copied: 'Link copy হয়েছে।',
  copyFailed: 'Copy হয়নি। Link-টা select করে copy করুন।',

  bots: 'যুক্ত bot',
  botsHint: 'আপনার site-এর bot যা পারে না, RAR-AI তা bot-কে দেখানো note থেকে বলে দেয়।',
  botsShared: 'Bot-কে দেখানো note: {count}টি',
  botsNotes: 'Note বাছুন',
  botOn: 'চালু',
  botOff: 'বন্ধ',
  botNotConnected: 'এখনো যুক্ত নয়',
  botToday: 'আজ {limit}টির {used}টি',
  botLimit: 'দিনে কয়টি প্রশ্ন',
  botSaved: 'রাখা হয়েছে।',
  botLimitWrong: '1 থেকে {max}-এর মধ্যে একটি সংখ্যা দিন।',

  info: 'App-এর তথ্য',
  version: 'Version',
  offline: 'Offline mode',
  offlineReady: 'প্রস্তুত',
  offlineNotReady: 'প্রস্তুত নয়',
  internet: 'Internet',
  online: 'চালু',
  disconnected: 'বন্ধ',
  storage: 'এই device-এ data',
  unknown: 'জানা নেই',
  whatsNew: 'নতুন কী আছে',
  check: 'Update দেখুন',
  checking: 'দেখা হচ্ছে…',
  latest: 'আপনার app সবচেয়ে নতুন version-এ আছে।',
  checkFailed: 'দেখা যায়নি। Internet ঠিক আছে কি না দেখে আবার চেষ্টা করুন।',
  clear: 'জমা app file মুছুন',
  clearHint: 'Chat, স্মৃতি ও সেটিংস নিরাপদ থাকবে।',
  clearAction: 'মুছে reload',
  clearOffline: 'Internet লাগবে।',
  clearConfirm: 'App file মুছে নতুন করে খুলবেন?',
};

export function useSettingsText(): SettingsText {
  return useI18n().locale === 'bn' ? SETTINGS_BN : SETTINGS_EN;
}
