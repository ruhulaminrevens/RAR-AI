/* The fourth set: written after the third one had been used to mend the bots. Asked once; its first result is the honest measure. */
"use strict";
const { NOT } = require("./questions.cjs");
const finance = [
  ["bank e ekhon koto taka roise", "ব্যালেন্স|মোট"], ["আজকের জমা কত হলো", "জমা|Deposit"], ["cheque pass hoise koyta", "Cleared|পাস|চেক"], ["gotomase collection koto silo", "গত মাস|11-2026"], ["alpha traders koto dise", "Alpha"], ["ajke kon party taka dey nai", "পার্টি|বাকি|কালেকশন"], ["khoroch ki beshi hoise ei mase", "খরচ"], ["kalke kon cheque ache", "চেক"], ["sobcheye boro cheque konta", "চেক"], ["approve baki koyta", "Approve|বাকি"],
  ["notun bank account add korbo kivabe", "Admin|সেটিংস"], ["cheque bounce hole ki korbo", "Bounced"], ["collection entry dibo kothay", "কালেকশন"], ["backup nibo kivabe", "Backup|ব্যাকআপ|Export"], ["password vule gesi", "পাসওয়ার্ড"], ["bhul entry disi", "Admin|ঠিক"], ["excel e namabo kivabe", "Export|Excel"], ["dark mode ache?", "."],
  ["tomar boyosh koto", "."], ["ki khobor", "."], ["ekta joke bolo", "."], ["bujhlam na", "."], ["12500 theke 3200 bad dile koto", "9,300"], ["aj ki bar", "বৃহস্পতি|বার"], ["kal sokal 11 tay bank e jete hobe mone korio", "11:00 am"]
];
const shop = [
  ["kom dame valo perfume den", "৳"], ["body spray ache?", "Body Spray"], ["2000 er niche gift", "৳"], ["meyeder jonno ki ache", "Women|Perfume|৳"], ["ata ki original", "নিয়ম|01788|original"], ["koto din lagbe pete", "দিন|01788"], ["dhakar baire delivery koto", "Delivery|৳"], ["cash on delivery ache?", "Cash|delivery"], ["order cancel korte chai", "01788"], ["amar order koi", "My account|01788"],
  ["offer e ki ki ache", "৳"], ["sobcheye beshi bikri hoy konta", "৳"], ["dokan kothay apnader", "Begum Bazar"], ["shukrobar khola?", "শুক্র|Sat|শনি"], ["attar koto kore", "Attar"], ["gift er jonno valo ki hobe", "৳"], ["taka ferot pabo?", "নিয়ম|01788"], ["discount code ache?", "coupon|offer|code"],
  ["hello", "."], ["apni ki manush?", "."], ["dhonnobad vai", "."], ["dam ta beshi", "."], ["apnar nam ki", "RAR-AI"], ["pore janabo", "."], ["phone number ta den", "01788"]
];
const staff = [
  ["ajke koyta order", "order"], ["gotokal bikri koto silo", "৳"], ["ei soptahe koto bikri", "৳"], ["processing e koyta order", "Processing"], ["kon product er stock shesh", "Stock"], ["sobcheye beshi biki kon product", "Demo"], ["cancel order koyta ei mase", "Cancelled|বাতিল"], ["average order koto takar", "৳"], ["sobcheye dami product konta", "৳"], ["konta ekdom bikri hoy na", "Demo"],
  ["notun product tulbo kivabe", "Add"], ["dam change korbo kemne", "price"], ["order refund korbo kivabe", "Refund"], ["coupon banabo kivabe", "Coupon"], ["category add korbo kivabe", "Categor"], ["chobi change korbo kivabe", "image|ছবি"], ["order status change korbo kivabe", "status"], ["invoice kivabe ber korbo", "invoice|Invoice"], ["customer order cancel korte chay", "Cancelled|cancel"], ["stock update korbo kivabe", "stock|Stock|Quantity"],
  ["ki obostha", "."], ["tumi ki korte paro", "order"], ["850 er 15%", "127.5"], ["ekhon koyta baje", "\\d:\\d\\d"], ["thanks bhai", "."]
];
module.exports = { NOT, finance, shop, staff };
