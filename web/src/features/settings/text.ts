import { useI18n } from '../../lib/i18n';

/**
 * Strings of the Profile and App sections (T149). They live beside their lazily loaded page, not in
 * web/src/locales, so that the first download stays inside the N03 budget. The type makes a missing or
 * extra Bangla key a compile error.
 */
export const SETTINGS_EN = {
  profile: 'Profile',
  photoHint: 'Shown in the sidebar. The middle square of a JPG or PNG is used.',
  upload: 'Upload photo',
  uploading: 'Uploading…',
  remove: 'Remove',
  removeLabel: 'Remove photo',
  name: 'Your name',
  saved: 'Profile updated.',
  photoUnsupported: 'This picture could not be opened. Choose a JPG or PNG.',
  photoTooLarge: 'This picture is too large. Choose one under 30 MB.',

  app: 'App',
  installHint: 'Install it on your phone or PC and open it from its own icon.',
  installed: 'Installed',
  steps: 'How to install',
  link: 'App link',
  linkHint: 'Open this link on another phone or PC to get the install button or steps there.',
  copy: 'Copy link',
  copied: 'Link copied.',
  copyFailed: 'Could not copy. Select the link and copy it.',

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
  clearHint: "Removes only this device's copy of the app. Your chats, memory and settings stay safe.",
  clearAction: 'Clear & reload',
  clearOffline: 'Needs an internet connection.',
  clearConfirm: 'Clear the app files and reload?',
};

export type SettingsText = typeof SETTINGS_EN;

export const SETTINGS_BN: SettingsText = {
  profile: 'Profile',
  photoHint: 'Sidebar-এ দেখা যাবে। JPG বা PNG ছবির মাঝের চারকোনা অংশ নেওয়া হয়।',
  upload: 'ছবি দিন',
  uploading: 'ছবি যাচ্ছে…',
  remove: 'সরান',
  removeLabel: 'ছবি সরান',
  name: 'আপনার নাম',
  saved: 'Profile বদলানো হয়েছে।',
  photoUnsupported: 'ছবিটা খোলা যায়নি। JPG বা PNG ছবি বেছে নিন।',
  photoTooLarge: 'ছবিটা অনেক বড়। 30 MB-এর ছোট ছবি বেছে নিন।',

  app: 'App',
  installHint: 'Phone বা PC-তে install করলে নিজের icon থেকে খুলবে।',
  installed: 'Install করা আছে',
  steps: 'Install-এর ধাপ',
  link: 'App-এর link',
  linkHint: 'এই link অন্য phone বা PC-তে খুললে সেখানে install-এর button বা ধাপ পাবেন।',
  copy: 'Link copy করুন',
  copied: 'Link copy হয়েছে।',
  copyFailed: 'Copy হয়নি। Link-টা select করে copy করুন।',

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
  check: 'Update আছে কি না দেখুন',
  checking: 'দেখা হচ্ছে…',
  latest: 'আপনার app সবচেয়ে নতুন version-এ আছে।',
  checkFailed: 'দেখা যায়নি। Internet ঠিক আছে কি না দেখে আবার চেষ্টা করুন।',
  clear: 'জমা app file মুছুন',
  clearHint: 'শুধু এই device-এর app-এর কপি মুছবে। আপনার chat, স্মৃতি ও সেটিংস নিরাপদ থাকবে।',
  clearAction: 'মুছে reload করুন',
  clearOffline: 'Internet লাগবে।',
  clearConfirm: 'App file মুছে নতুন করে খুলবেন?',
};

export function useSettingsText(): SettingsText {
  return useI18n().locale === 'bn' ? SETTINGS_BN : SETTINGS_EN;
}
