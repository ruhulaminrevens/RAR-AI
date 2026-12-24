/* What people really type at the bots, with a pattern the answer must match. Bangla, romanized Bangla (as Ruhul types), English, misspellings.
   NOT is what a missed question looks like; it must never match unless the row says "miss". */
"use strict";
const NOT = "জানি না|জানা নেই|বুঝতে পারিনি|cannot answer|did not get";
/* [question, pattern] ; a third item true = asked right after the one before it (the chat goes on) */
const finance = [
  /* figures */
  ["ajker collection koto", "Approved কালেকশন ৳ 1,87,000"], ["aajke koto collection holo", "1,87,000"], ["gotokal er kalekshon koto chilo", "99,000"], ["collection koto ajk", "1,87,000"],
  ["bank e koto taka ache", "ব্যালেন্স ৳"], ["bank balance koto", "ব্যালেন্স ৳"], ["kon bank e sobcheye beshi taka", "ব্যালেন্স ৳"], ["dutch bangla te koto ase", "DBBL"],
  ["pending cheque koyta", "Pending চেক 2টা"], ["koyta chek baki ache", "চেক 2টা"], ["cek baki koita", "চেক 2টা"], ["100202 number cheque er obostha ki", "100202"],
  ["hate nogod koto", "নগদ|Cash খাতা"], ["cash e koto taka ase", "নগদ|Cash খাতা"], ["cash e kono vul ache?", "Cash|নগদ"],
  ["এই মাসের কালেকশন কি গত মাসের চেয়ে বেশি?", "বেশি|কম"], ["ei mase collection goto maser theke kom na beshi", "বেশি|কম"], ["compare this month collection with last month", "বেশি|কম"],
  ["সবচেয়ে বেশি কালেকশন কোন পার্টির?", "Beta Store|Alpha Traders"], ["top party ke", "Beta Store|Alpha Traders"], ["ei mase kon party sobcheye beshi taka dise", "Beta Store|Alpha Traders"],
  ["কোন পার্টি কালেকশন দেয়নি?", "পার্টি"], ["kon kon party taka dey nai ei mase", "পার্টি"], ["মোট কয়টা পার্টি আছে?", "পার্টি.*টা|টা পার্টি"],
  ["আজকের সারাংশ দাও", "কালেকশন[\\s\\S]*চেক"], ["ajker obostha ki", "কালেকশন[\\s\\S]*চেক"], ["ajker report dao", "কালেকশন[\\s\\S]*চেক"], ["what's the situation today", "কালেকশন[\\s\\S]*চেক"],
  ["আজ কত টাকা খরচ হয়েছে?", "খরচ|Cash খাতা"], ["gotokal koto khoroch hoise", "খরচ|Cash খাতা"],
  ["amar ajker kaj ki", "এন্ট্রি|বাকি"], ["ki ki dekha dorkar", "দেখা দরকার|জরুরি কিছু নেই"], ["joruri kichu ache?", "দেখা দরকার|জরুরি কিছু নেই"], ["lav koto holo", "লাভ-ক্ষতি"], ["stock koto ache", "ইনভেন্টরি|Inventory"],
  /* the chat goes on */
  ["আজকের কালেকশন কত?", "1,87,000"], ["ar gotokal?", "99,000", 1], ["ar ei mase?", "এই মাসে", 1], ["ar bank?", "ব্যালেন্স ৳", 1], ["bistarito bolo", "ব্যালেন্স ৳", 1], ["thik ache", "বলুন|লাগলে|আছি|দেখব", 1],
  ["Pending চেক কয়টা?", "2টা"], ["shob dekhao", "100101[\\s\\S]*100202", 1],
  /* how to */
  ["cheque entry kivabe dibo", "চেক পোস্টিং"], ["চেক কীভাবে পোস্ট করব?", "চেক পোস্টিং"], ["how do I post a cheque", "চেক পোস্টিং"], ["cheque clear hole ki korbo", "চেক স্ট্যাটাস"], ["cheque bounce korle ki korte hobe", "চেক স্ট্যাটাস"],
  ["collection entry dibo kivabe", "কালেকশন এন্ট্রি"], ["collection approve korbo kivabe", "Approve"], ["ke approve korte pare", "Admin"], ["bank closing kivabe kore", "ব্যাংক ক্লোজিং"], ["cash khata kivabe bondho korbo", "দিন বন্ধ"],
  ["ভুল এন্ট্রি দিলে কী করব?", "Admin|এডিট"], ["entry vul hoise ekon ki korbo", "Admin|এডিট"], ["password change korbo kivabe", "সেটিংস"], ["পাসওয়ার্ড ভুলে গেছি", "Admin"], ["dark mode koi", "সেটিংস|থিম"], ["excel e kivabe namabo", "Export|Excel"],
  ["backup kobe hoy", "রাত ১২"], ["notun user add korbo kivabe", "Admin"], ["phone e app install kivabe", "Install app|Home Screen"], ["net na thakle ki hobe", "অফলাইন|sync"], ["tally te ki entry jay", "Tally"], ["missing pata ki", "পাতা"], ["নতুন পার্টি যোগ করব কীভাবে?", "পার্টি তালিকা"],
  ["office koyta theke", "১১"], ["reminder kivabe dibo", "রিমাইন্ডার"], ["app update korbo kivabe", "আপডেট"], ["ajke ki bar", "বার"], ["ekhon koyta baje", "টা|:"],
  /* talk */
  ["assalamu alaikum", "ওয়ালাইকুম"], ["kemon achen", "ভালো"], ["tumi ke", "RAR-AI"], ["tomar nam ki", "RAR-AI"], ["tomake ke banaise", "Ruhul|RAR-AI"], ["tumi ki manush", "মানুষ নই"], ["dhonnobad vai", "ধন্যবাদ|স্বাগতম"], ["shuvo ratri", "শুভ রাত্রি"],
  ["ekta joke bolo", "."], ["khub tired lagtese", "বিরতি|বিশ্রাম"], ["khaiso?", "খাই না|খাবার"], ["mon kharap", "খারাপ"], ["ki korteso", "."], ["ki ki paro", "পারি"], ["tumi khub valo", "ধন্যবাদ|ভালো লাগ"], ["bye", "আল্লাহ হাফেজ|ভালো থাক"], ["sorry", "সমস্যা নেই"], ["ok", "."], ["haha", "হা"],
  ["25000 + 12% koto", "28,000"], ["৫ লাখ থেকে ৭৫ হাজার বাদ দিলে কত?", "4,25,000"], ["1200*15", "18,000"], ["kal bikel 4 tay karim er check joma dite mone koriye dio", "খসড়া[\\s\\S]*4:00 pm"], ["bangladesh er rajdhani ki", null]
];
const shop = [
  ["perfume dekhan", "Perfume"], ["500 takar moddhe ki ache", "৳ 500"], ["1000 takar niche perfume den", "Perfume B"], ["kom dame valo perfume", "Perfume"], ["body spray ache?", "Body Spray"], ["সেন্ট আছে নাকি?", "Perfume"], ["cheleder jonno perfume", "Men"], ["meyeder perfume lagbe", "Women"], ["bou er jonno gift", "Women|Gift"], ["বন্ধুকে গিফট দেব, কী দেওয়া যায়?", "Gift"],
  ["jaguar er dam koto", "2,050"], ["জাগুয়র আছে?", "Jaguar"], ["offer ache?", "Perfume B"], ["kono discount cholche", "Perfume B"], ["what is on offer?", "Perfume B"], ["notun ki ache", "Demo"], ["sobcheye valo konta", "Demo"], ["best seller ki", "Demo"],
  /* follow ups */
  ["perfume dekhan", "Perfume"], ["1000 er moddhe", "Perfume B", 1], ["aro dekhan", "Demo|আর নেই", 1], ["cheleder", "৳", 1], ["prothom ta kemon", "৳", 1], ["eta nibo", "cart", 1], ["dam koto", "৳", 1],
  /* delivery, payment, trust */
  ["delivery charge koto", "Home delivery"], ["dhakar baire delivery den?", "Delivery"], ["koto din lage pete", "phone|01788"], ["কবে পাবো?", "phone|01788"], ["cash on delivery ache", "Cash on delivery"], ["bikash e taka dewa jabe?", "Cash on delivery"], ["age taka dite hobe?", "Cash on delivery|checkout"],
  ["product original to?", "01788|phone"], ["নকল হলে?", "01788|নিয়ম"], ["ferot dewa jabe", "নিয়ম"], ["vanga product paile ki korbo", "01788|নিয়ম"], ["order kivabe korbo", "Checkout"], ["amar order kothay", "Order"], ["order cancel korte chai", "01788|phone"], ["apnader dokan kothay", "Begum Bazar"], ["phone number den", "01788"], ["kokhon khola thake", "10"], ["শুক্রবার খোলা?", "শুক্রবার"], ["whatsapp ache?", "01788|phone"], ["paikari kinte chai", "01788|phone"], ["dealer hote chai", "01788|phone"],
  /* advice */
  ["edt ar edp er parthokko ki", "EDP"], ["perfume koto khon thake", "ঘণ্টা"], ["ghran beshi khon thakar upay", "কবজি|ত্বক"], ["perfume r body spray er difference ki", "body spray"], ["গরমে কোনটা ভালো হবে?", "হালকা"], ["biye te konta porbo", "."], ["skin e problem hobe?", "ত্বক"], ["মেয়াদ কত দিন?", "মেয়াদ"], ["office e bebohar er jonno", "হালকা"],
  /* talk */
  ["assalamu alaikum", "ওয়ালাইকুম"], ["kemon achen", "ভালো"], ["apni ke", "RAR-AI"], ["apni ki manush", "মানুষ নই"], ["dhonnobad", "ধন্যবাদ|স্বাগতম"], ["dam beshi", "offer|কম"], ["ektu kom rakhen vai", "কমাতে পারি না"], ["pore janabo", "."], ["ok", "."], ["na lagbe na", "."], ["manusher sathe kotha bolbo", "01788"], ["bad service", "দুঃখিত"], ["lagbe", "."], ["bye", "."], ["ki ki paren", "."]
];
const staff = [
  ["ajker order koyta", "order"], ["aj koto bikri hoise", "order"], ["gotokal koto bikri", "order"], ["ei maser sale koto", "এই মাসে"], ["processing order koyta", "Processing"], ["pending order ache?", "order"], ["কয়টা order এখনো পাঠানো হয়নি?", "Processing"], ["goto maser theke bikri beshi na kom", "বেশি|কম|সমান"], ["compare this week with last week sales", "বেশি|কম|সমান"], ["sobcheye beshi bikri kon product", "Demo"], ["top selling product", "Demo"], ["konta bikri hoy na", "Demo"], ["last order gula dekhao", "#"], ["average order value koto", "গড়"],
  ["stock sesh konta", "Body Spray C"], ["kon product er stock kom", "Perfume"], ["perfume b er dam koto", "890"], ["stock koto ache perfume b", "Stock"], ["মোট কয়টা product আছে?", "6"], ["kon product er description nai", "description"], ["sobcheye dami product konta", "Gift Box"],
  ["আজ কত order?", "order"], ["ar gotokal?", "গতকাল", 1], ["ar ei mase?", "এই মাসে", 1], ["ekon bolen", "এই মাসে", 1],
  ["notun product add korbo kivabe", "Add new"], ["product er dam change korbo kivabe", "Regular price|Sale price"], ["offer kivabe dibo", "Sale price"], ["order er status kivabe bodlabo", "status"], ["order cancel korbo kivabe", "Cancelled"], ["refund kivabe dey", "Refund"], ["coupon banabo kivabe", "Coupons"], ["invoice print korbo kivabe", "invoice|Invoice"], ["courier book korbo kivabe", "Smart Courier|Book Parcels"], ["bkash payment verify korbo kivabe", "Advance Payments"], ["incomplete order ki", "phone|ফোন"], ["staff add korbo kivabe", "Add staff"], ["cache clear korbo kivabe", "Purge All"], ["delivery charge kothay bodlabo", "Rates|Shipping"], ["customer block korbo kivabe", "Checkout"], ["report kothay pabo", "Analytics|Report"], ["stock update korbo kivabe", "Inventory|staff"], ["fake order chinbo kivabe", "RAR Checkout"], ["customer review kothay", "Reviews"], ["password vule gesi", "Lost your password"],
  ["assalamu alaikum", "ওয়ালাইকুম"], ["kemon achen", "ভালো"], ["tumi ke", "RAR-AI"], ["dhonnobad", "ধন্যবাদ|স্বাগতম"], ["ekta joke bolo", "."], ["25000 + 12%", "28,000"], ["ekhon koyta baje", ":|টা"], ["ki ki paro", "পারি"], ["tumi khub valo", "ধন্যবাদ|ভালো লাগ"], ["bangladesh er rajdhani ki", null], ["dam komao perfume b er", "নিজে"], ["order delete koro", "নিজে"]
];
module.exports = { NOT, finance, shop, staff };
