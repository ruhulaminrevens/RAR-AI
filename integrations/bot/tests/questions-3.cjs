/* The third set: written after the bots passed the first two, asked once, and left as it was. See questions-2.cjs. */
"use strict";
const { NOT } = require("./questions.cjs");
const finance = [
  ["gotokaler hisab ta den", "কালেকশন|Cash"], ["amader hate akhon koto cash ase", "Cash|নগদ"], ["কোন কোন চেক বাউন্স হয়েছে", "Bounced"], ["ei mase total collection koto uthlo", "এই মাসে"], ["islami bank e koto ache", "IBBL|ব্যালেন্স"], ["kar kache theke beshi taka paisi ei mase", "Beta Store|Alpha Traders"], ["collection ki barse na komse", "বেশি|কম"], ["ajke ki ki korte hobe", "দেখা দরকার|বাকি|todo"], ["last closing kobe disi", "ক্লোজিং"], ["cheque er book shesh hoye jacche kina", "চেক বই"],
  ["user er role change korbo kivabe", "Admin"], ["report print korte parchi na", "Export|print"], ["notification bondho korbo kivabe", "সেটিংস"], ["party er phone number kothay", "পার্টি তালিকা"], ["ekta entry delete korte chai", "Admin"], ["cash e 500 taka kom ase ki korbo", "Cash|নগদ"], ["app e dhukte partesi na", "Admin|পাসওয়ার্ড"], ["closing er por change kora jay?", "Admin"],
  ["valo asi, tumi?", "ভালো"], ["tumi ghumao na?", "."], ["aj onek kaj", "."], ["thank you so much", "ধন্যবাদ|স্বাগতম"], ["3 lakh 50 hajar er 5% koto", "17,500"], ["1000 ke 4 diye vag korle koto", "250"], ["porshu 3 tay meeting mone koriye diben", "3:00 pm"]
];
const shop = [
  ["amar jonno akta perfume choose kore den", "Perfume"], ["1500 takar perfume", "৳"], ["চকলেট আছে?", "পাইনি|বুঝতে"], ["dorall collection ache?", "পাইনি|বুঝতে|Dorall"], ["sob theke dami perfume konta", "৳"], ["husband er jonno ki nibo", "Men|Perfume"], ["perfume er dam koto theke shuru", "৳"], ["halka gondher kichu ache", "."], ["sylhet e pathaben?", "Delivery|01788"], ["delivery free naki", "Delivery"],
  ["bkash korbo kivabe", "checkout"], ["bill dite partesi na", "checkout|01788"], ["parcel vanga aise", "01788"], ["size change kora jabe?", "নিয়ম|01788"], ["ami ki guarantee pabo", "নিয়ম|01788"], ["apnara koyta porjonto khola", "10"], ["mirpur theke kivabe jabo apnader dokane", "Begum Bazar"], ["apnader page er link den", "01788|site"], ["ek sathe 50 pis nile koto porbe", "01788"], ["perfume dile kapor e dag pore?", "."],
  ["assalamualaikum bhai, perfume lagbe", "Perfume"], ["kichu na, emni dekhtesi", "."], ["ok vai pore asbo", "."], ["apni onek helpful", "."], ["ki silo ager ta", "."]
];
const staff = [
  ["aj ker sale kemon holo", "৳"], ["gotokaler order gula", "গতকাল"], ["কোন product এর stock বাড়াতে হবে", "Stock শেষ|কমে"], ["completed order koyta ase", "Completed"], ["ei maser top 5 product", "Demo"], ["perfume e er stock koto", "Stock"], ["draft product koyta", "খসড়া"], ["ajke koto takar order ashche", "৳"], ["last week er bikri", "৳"], ["amar shob theke valo product konta", "Demo"],
  ["order edit korbo kivabe", "Order|order"], ["product hide korbo kivabe", "Catalog|visibility|Publish"], ["label print korte chai", "label"], ["customer ke sms pathao", "নিজে"], ["steadfast booking dibo kothay", "Book Parcels"], ["advance taka na dile ki korbo", "Advance|RAR Checkout|ফোন"], ["website slow keno", "Purge All"], ["notun staff er password dibo kivabe", "Add staff|password"], ["free delivery offer dibo kivabe", "Shipping|RAR Checkout|Rates"], ["out of stock product show korbe na kivabe", "Inventory|stock"],
  ["kaj kemon cholche", "."], ["tumi ki shob jano", "."], ["apnake ke chalay", "NABIAD|RAR-AI"], ["1250*36", "45,000"], ["ajker tarikh", "\\d\\d-\\d\\d-\\d{4}"]
];
module.exports = { NOT, finance, shop, staff };
