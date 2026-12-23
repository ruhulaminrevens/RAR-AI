/** T152 — money, account and contact details never leave a site bot. Synthetic values only. */
import { describe, expect, it } from 'vitest';
import { hasPrivateData } from '../../shared/privateData';

describe('hasPrivateData', () => {
  it.each([
    'রহিম ৫০০ টাকা দিয়েছে',
    '500tk বাকি',
    '৳ 1200 জমা',
    'Tk. 750 due',
    '৳২,৫০,০০০ জমা',
    'মোট ২ লাখ বাকি কার?',
    '৩ লক্ষ টাকার চেক',
    '15k পাঠাব?',
    'balance 12,500 কেন',
    '01712-345678 নম্বরটা কার',
    '০১৭১২৩৪৫৬৭৮',
    '+880 1712 345 678',
    'a/c 1234567',
    'who is a.b@example.com',
    '$20 কেন',
    '5000/- voucher',
  ])('keeps "%s" inside', (text) => expect(hasPrivateData(text)).toBe(true));

  it.each([
    'SmartDocs-এ lab report কোথায় রাখি?',
    'অফিস কয়টায় শুরু?',
    'office 11:00 টায় শুরু?',
    '2026-12-23 তারিখে ছুটি?',
    '২৩/১২/২০২৬ ছুটি আছে?',
    'টাকা জমার নিয়ম কী?',
    'কোন ৩টি folder লাগে?',
    'Finance Suite v6.276-এ নতুন কী?',
    '2 kg packet-এর নিয়ম',
    'Windows 11 24H2 কী?',
  ])('lets "%s" through', (text) => expect(hasPrivateData(text)).toBe(false));
});
