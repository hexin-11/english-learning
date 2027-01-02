/* British Council IELTS Academic venues, verified against the listed official
   directories. Most redirect to an interactive booking calendar. Their empty
   arrays mean "check on the booking site", not "no dates" or "sold out". */
(function () {
  "use strict";

  const register = "https://ieltsregistration.britishcouncil.org/";
  const day = "2027-01-02";
  const venues = [];
  const zones = {
    KR: "Asia/Seoul", TW: "Asia/Taipei", JP: "Asia/Tokyo", SG: "Asia/Singapore",
    TH: "Asia/Bangkok", MY: "Asia/Kuala_Lumpur", CA: "America/Toronto"
  };
  function add(cityId, slug, label, labelEn, source, registration, extra) {
    const region = cityId.slice(0, 2).toUpperCase();
    const timeZone = cityId === "ca-calgary" ? "America/Edmonton" :
      cityId === "ca-vancouver" ? "America/Vancouver" : zones[region];
    venues.push({
      id: cityId + "-bc-" + slug, cityId, region, label, labelEn, timeZone, source,
      bookingUrl: register + registration, scope: "venue", provider: "bc",
      live: false, bookingOnly: true, asOf: region === "CA" ? "2027-01-01" : day,
      computer: [], paper: [], ...extra
    });
  }

  const korea = "https://www.britishcouncil.kr/en/exam/ielts/dates-fees-locations/test-venues";
  for (const [city, slug, label, labelEn, labelKo] of [
    ["seoul", "city-hall", "首尔英国文化教育协会（市厅）", "British Council Seoul", "서울 주한영국문화원"],
    ["seoul", "gangnam-hub", "江南数字测评中心", "Gangnam Digital Assessment Hub", "강남 디지털 평가 허브"],
    ["seoul", "gangnam-daekyo", "江南 Daekyo Wujulearn", "Gangnam Daekyo Wujulearn Language Space", "강남 대교 우주런 랭귀지 스페이스"],
    ["seoul", "boramae", "波拉美 Daekyo 大厦", "Boramae Daekyo Tower", "보라매 대교타워"],
    ["seoul", "gasan", "加山 Team Sky 教育中心", "Gasan Team Sky Education", "가산 팀스카이 교육센터"],
    ["seoul", "magok", "麻谷 Daekyo 语言广场", "Magok Daekyo Language Square", "마곡 대교 랭귀지 스퀘어"],
    ["daejeon", "cezanne", "大田塞尚职业专门学校", "Daejeon Cezanne Vocational School", "대전 세잔 직업전문학교"],
    ["daegu", "bigstone", "大邱 Bigstone 语言学院", "Daegu Bigstone English", "대구 빅스톤 어학원"],
    ["busan", "edm", "釜山 edm 留学中心", "Busan edm Uhak", "부산 edm 유학센터"]
  ]) add("kr-" + city, slug, label, labelEn, korea, "?country=KR&lang=en", { labelKo });

  // British Council Japan lists Eiken and Berkeley House as test partners.
  const japan = "https://www.britishcouncil.jp/en/exam/ielts/test-dates-fees-locations";
  const eiken = "https://www.eiken.or.jp/ielts/schedule/";
  const cities = [
    ["yokohama", "横滨", "Yokohama"], ["fukuoka", "福冈", "Fukuoka"],
    ["hiroshima", "广岛", "Hiroshima"], ["sendai", "仙台", "Sendai"]
  ].map(([slug, name, english]) => ({
    id: "jp-" + slug, region: "JP", timeZone: zones.JP, label: "日本 · " + name,
    labelEn: "Japan · " + english, scope: "city", provider: "bc", source: eiken,
    bookingUrl: register + "?organisation=eiken", live: false, asOf: day, computer: [], paper: []
  }));
  const months = ["2027-01", "2027-02", "2027-03"];
  const days = {
    "東京テストセンター（東京駅前）": [[7,8,9,10,11,12,14,15,16,17,18,19,21,22,23,24,25,26,28,29,30,31], [1,2,3,4,5,6,7,8,9,11,12,13,14,15,16,17,18,19,20,22,23,25,26,27,28], [1,2,3,4,5,6,7,8,9,10,11,12,15,16,18,19,20,21,22,23,25,26,27,28,29,30,31]],
    "東京テストセンター（麹町駅前）": [[], [], []],
    "横浜テストセンター": [[16,21,24], [3,6,20,25], [6,13,26,30]],
    "大阪テストセンター": [[7,8,9,11,12,14,15,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31], [1,2,3,4,5,6,7,8,9,10,11,12,13,15,16,17,18,19,20,22,25,26], [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,19,20,21,23,25,26,27,30,31]],
    "福岡テストセンター": [[9,11,16,21,24], [6,13,20,25,27], [6,13,20,26,30,31]],
    "広島テストセンター": [[24], [20], [6,30]],
    "仙台テストセンター": [[24], [20], [6]]
  };
  for (const [city, slug, label, labelEn, eikenVenue] of [
    ["tokyo", "station", "英检协会东京站", "Eiken Tokyo Station", "東京テストセンター（東京駅前）"],
    ["tokyo", "kojimachi", "英检协会麹町站", "Eiken Kojimachi Station", "東京テストセンター（麹町駅前）"],
    ["osaka", "eiken", "英检协会大阪", "Eiken Osaka", "大阪テストセンター"],
    ["yokohama", "eiken", "英检协会横滨", "Eiken Yokohama", "横浜テストセンター"],
    ["fukuoka", "eiken", "英检协会福冈", "Eiken Fukuoka", "福岡テストセンター"],
    ["hiroshima", "eiken", "英检协会广岛", "Eiken Hiroshima", "広島テストセンター"],
    ["sendai", "eiken", "英检协会仙台", "Eiken Sendai", "仙台テストセンター"]
  ]) {
    const computer = days[eikenVenue].flatMap((dates, index) =>
      dates.map(d => months[index] + "-" + String(d).padStart(2, "0")));
    add("jp-" + city, slug, label, labelEn, eiken, "?organisation=eiken", {
      live: true, bookingOnly: false, eikenVenue, labelJa: eikenVenue, computer, publishedMonths: [...months]
    });
  }
  add("jp-tokyo", "ichigaya", "市谷 Berkeley House", "Berkeley House Ichigaya", japan, "?organisation=UK-PLUS-Nagoya");

  const taiwan = "https://www.britishcouncil.org.tw/exam/ielts/locations-venues";
  add("tw-taipei", "xinyi", "台北信义大安", "Taipei Xinyi Da'an", taiwan, "?country=tw");
  add("tw-taipei", "wordgod", "台北字神帝国", "Taipei WordGod", taiwan, "?country=tw");
  add("tw-taichung", "dell", "台中戴尔美语", "Taichung Dell English", taiwan, "?country=tw");
  add("tw-kaohsiung", "city", "高雄城市文教", "Kaohsiung City Education", taiwan, "?country=tw");
  add("sg-singapore", "napier", "纳比雅路 30 号", "British Council Napier",
    "https://ielts.org/test-centres/british-council-napier", "?country=sg");

  const thailand = "https://www.britishcouncil.or.th/en/ielts-test-locations";
  for (const [city, slug, label, labelEn] of [
    ["bangkok", "siam-square", "暹罗广场", "British Council Siam Square"],
    ["bangkok", "sukhumvit", "Westminster 素坤逸 Emsphere", "Westminster Sukhumvit Emsphere"],
    ["bangkok", "samyan", "Westminster 朱拉三燕", "Westminster Chula-Samyan"],
    ["bangkok", "ladprao", "Westminster 拉抛", "Westminster Ladprao"],
    ["bangkok", "pinklao", "Westminster Pinklao", "Westminster Pinklao"],
    ["bangkok", "siam-mbk", "Westminster 暹罗 MBK", "Westminster Siam-MBK"],
    ["bangkok", "silom", "Westminster 是隆", "Westminster Silom"],
    ["bangkok", "siam-university", "暹罗大学", "Siam University"],
    ["bangkok", "bangkapi", "Westminster 邦卡皮", "Westminster Bangkapi"],
    ["chiang-mai", "westminster", "清迈 Westminster 英语学校", "Westminster School of English Chiang Mai"],
    ["chiang-mai", "yupparaj", "清迈 Yupparaj Wittayalai 学校", "Yupparaj Wittayalai School"]
  ]) add("th-" + city, slug, label, labelEn, thailand, "?country=th");

  const malaysia = "https://www.britishcouncil.my/ielts-test-locations";
  for (const [city, slug, label, labelEn] of [
    ["kualalumpur", "ampang", "英国文化教育协会安邦路考场", "British Council Kuala Lumpur"],
    ["kualalumpur", "mid-valley", "谷中城 Iverson", "Mid Valley City Iverson KL Branch 2"],
    ["kualalumpur", "mont-kiara", "满家乐 ACE 教育中心", "Mont Kiara ACE Education"],
    ["penang", "sentral", "槟城 Sentral 学院", "Sentral College Penang"],
    ["penang", "iverson", "峇六拜 Iverson", "Bayan Lepas Iverson Penang"],
    ["johorbahru", "peoplelogy", "柔佛新山 PEOPLElogy", "PEOPLElogy Johor"]
  ]) add("my-" + city, slug, label, labelEn, malaysia, "?country=my");

  // Use a centre's own booking alias when present. Some Canadian centres only
  // link to General Training, so use the official general entry for Academic.
  const provinces = { toronto: "ontario", ottawa: "ontario", montreal: "quebec", vancouver: "british-columbia", calgary: "alberta" };
  for (const [city, slug, name, registration] of [
    ["toronto", "ilsc-toronto-443", "ILSC 443 University Ave", "orsnbc?organisation=ilsctoronto"],
    ["toronto", "positivelylanguages-toronto", "Positively Languages Toronto", "?organisation=positivelylanguages"],
    ["toronto", "bitts-toronto", "BITTS Toronto", "orsnbc?organisation=BITTS"],
    ["toronto", "george-brown-college-computer-lab", "George Brown Polytechnic", "?organisation=georgebrowncollege"],
    ["toronto", "oxford-international-north-america", "Oxford International Toronto", "orsnbc?organisation=OXFORD-INTERNATIONAL-TORONTO"],
    ["toronto", "seneca-polytechnic-york-campus", "Seneca Polytechnic York Campus", ""],
    ["toronto", "humber-ielts", "Humber International Graduate School", "?organisation=humbercollege"],
    ["vancouver", "ilsc-langara-college", "ILSC Langara College", "ors/find-test?organisation=ilscvancouver"],
    ["vancouver", "oxford-international", "Oxford International Vancouver", "?organisation=oxford_international"],
    ["vancouver", "commercial-broadway", "MOSAIC Engage Commercial Broadway", "orsnbc?organisation=mosaic-engage"],
    ["vancouver", "bitts-west-vgc-international-college", "BITTS West VGC International College", "?organisation=bittsw"],
    ["vancouver", "ilsc-vancouver", "ILSC Vancouver", "orsnbc?organisation=ilscvancouver"],
    ["vancouver", "mosaic-engage", "MOSAIC Engage Vancouver", "orsnbc?organisation=mosaic-engage"],
    ["vancouver", "positivelylanguages-vancouver", "Positively Languages Vancouver", "?organisation=positivelylanguages"],
    ["calgary", "equilibrium-testing-centre", "Equilibrium Testing Centre", ""],
    ["calgary", "xyna-international", "Xyna International", "?organisation=XYNA"],
    ["calgary", "ad-tutoring", "A&D Tutoring Bannister Rd", "?organisation=AandDTutoring"],
    ["calgary", "bitts-central-calgary", "BITTS Central Calgary", "orsnbc?organisation=BITTSCentral"],
    ["ottawa", "britih-council-canada-carleton-university", "Carleton University", ""],
    ["ottawa", "bitts-ottawa-canada", "BITTS Ottawa", "orsnbc?organisation=BITTS"],
    ["montreal", "academie-linguistique-charlemagne", "Académie Linguistique Charlemagne", ""],
    ["montreal", "cecl-uqam", "CECL-UQAM", "orsnbc?organisation=cecl-uqam"],
    ["montreal", "concordia-university-ielts", "Concordia University", "orsnbc?organisation=Concordia-Continuing-Education"],
    ["montreal", "elc-college-jean-talon", "ELC College Jean Talon", "orsnbc?organisation=elc_college"],
    ["montreal", "ilsc-montreal", "ILSC Montreal", "orsnbc?organisation=ilscmontreal"]
  ]) {
    const source = "https://www.ielts.ca/" + provinces[city] + "/" + city + "/" + slug + "/";
    add("ca-" + city, slug, name, name, source, registration);
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { venues, cities };
  if (typeof window !== "undefined") window.IELTSBritishCouncil = { venues, cities };
})();
