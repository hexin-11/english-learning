/* Official IELTS Academic dates. All dates are local to the exam venue.
   This file also supplies the Worker's upstream allowlist. No user URLs. */
(function () {
  "use strict";

  const asOf = "2026-12-27";
  const month = (ym, days) => days.map((day) => ym + "-" + String(day).padStart(2, "0"));
  const press = "https://www.chinaielts.org/press-office/";
  const summer = press + "IELTS-Chinese-Mainland-Exam-Registration-2026-7-9";
  const autumn = press + "ielts-eTRF";
  const winter = press + "jan-to-march-ielts-seats";
  const suzhou = "https://www.xjtlu.edu.cn/wp-content/uploads/2026/12/IELTS-2027-CN.pdf";
  const guangzhou = "https://ielts.zhku.edu.cn/info/1016/2945.htm";
  const december = press + "dec-late-available-ielts-seats";
  const added = press + "dec-chengdu-foshan-increase-ielts-seats";
  // The national first-quarter schedule is also published by XJTLU in Suzhou.
  const q1 = [
    ...month("2027-01", [5,6,7,8,9,10,12,13,14,15,16,17,19,20,21,22,23,24,25,26,27,28,29,30,31]),
    ...month("2027-02", [1,15,16,17,18,19,20,21,23,24,25,26,27,28]),
    ...month("2027-03", [1,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,23,24,25,26,27,28,29,30,31])
  ];
  const locations = [{
    id: "cn", region: "CN", label: "中国大陆 · 全国计划", labelEn: "Mainland China · National schedule",
    scope: "national", live: false, asOf, source: winter,
    sources: {
      "2026-07": summer, "2026-08": summer, "2026-09": summer,
      "2026-10": autumn, "2026-11": autumn, "2026-12": autumn
    },
    computer: [
      ...month("2026-07", [1,3,4,5,7,8,10,11,12,14,15,17,18,19,21,22,24,25,26,28,29,31]),
      ...month("2026-08", [1,2,4,5,7,8,9,11,12,14,15,16,18,19,21,22,23,25,26,28,29,30]),
      ...month("2026-09", [2,4,5,6,9,11,12,13,16,18,19,20,23,29]),
      // Oct 10–11 cancelled. See https://www.chinaielts.org/press-office/announcement
      ...month("2026-10", [9,14,16,17,18,21,23,24,25,28,30]),
      ...month("2026-11", [1,4,6,8,11,13,14,15,18,20,22,25,27,28,29]),
      ...month("2026-12", [2,4,5,6,9,11,12,13,16,18,19,20,23,25,26,27,30]),
      ...q1
    ],
    paper: [...month("2026-07", [11,18,25]), ...month("2026-08", [1,8,15,22,29])]
  }];

  // December announcement: at least one centre in the city listed this date.
  // Do not project national dates onto cities without a local source.
  const common = [19,20,23,25,26,27,30];
  const mainland = [
    ["北京", "Beijing", common],
    ["上海", "Shanghai", common],
    ["广州", "Guangzhou", [19,20,22,26,27,29,30]],
    ["深圳", "Shenzhen", [19,20,22,26,27,29]],
    ["苏州", "Suzhou", common],
    ["南京", "Nanjing", common],
    ["太原", "Taiyuan", common],
    ["大连", "Dalian", common],
    ["武汉", "Wuhan", common],
    ["济南", "Jinan", common],
    ["长沙", "Changsha", common],
    ["杭州", "Hangzhou", [19,20,23,25,26,30]],
    ["常州", "Changzhou", common],
    ["宁波", "Ningbo", common],
    ["重庆", "Chongqing", common],
    ["徐州", "Xuzhou", common],
    ["呼和浩特", "Hohhot", common],
    ["石家庄", "Shijiazhuang", common],
    ["青岛", "Qingdao", common],
    ["西安", "Xi'an", [20,23,25,26,27,30]],
    ["长春", "Changchun", common],
    ["沈阳", "Shenyang", [19,23,25,26,27,30]],
    ["合肥", "Hefei", common],
    ["扬州", "Yangzhou", [19,20,25,26,27,30]],
    ["南昌", "Nanchang", common],
    ["哈尔滨", "Harbin", [23,25,26,27,30]],
    ["兰州", "Lanzhou", [19,20,23,25,27,30]],
    ["厦门", "Xiamen", [19,22,26,29]],
    ["珠海", "Zhuhai", [19,22,27,29]],
    ["温州", "Wenzhou", [19,20,25,26,30]],
    ["郑州", "Zhengzhou", [19,20]],
    ["无锡", "Wuxi", common],
    ["海口", "Haikou", [19,23,25]],
    ["天津", "Tianjin", [19,20,23,25,26]],
    ["镇江", "Zhenjiang", [23,25,30]],
    ["南宁", "Nanning", [19,23,26,29]],
    ["南通", "Nantong", [25,26,30]],
    ["福州", "Fuzhou", [19,25,29,30]],
    ["成都", "Chengdu", [4,5,9,11,13,16,18,25,26,27,30], added],
    ["佛山", "Foshan", [2,4,9,11,12,19,23,25,30], added],
    ["昆明", "Kunming", [20,30]],
    ["开封", "Kaifeng", [19]]
  ];
  for (const [name, city, days, source = december] of mainland) {
    const id = "cn-" + city.toLowerCase().replace("'", "");
    const computer = month("2026-12", days);
    const sources = {};
    if (id === "cn-guangzhou" || id === "cn-suzhou") {
      for (const ym of ["2027-01", "2027-02", "2027-03"]) sources[ym] = id === "cn-guangzhou" ? guangzhou : suzhou;
      // Guangzhou published a smaller set than the national schedule.
      const exclusions = new Set(["2027-01-07","2027-01-12","2027-01-13","2027-01-15","2027-01-21","2027-01-25","2027-03-08","2027-03-15"]);
      computer.push(...q1.filter((date) => id === "cn-suzhou" || !exclusions.has(date)));
    }
    locations.push({
      id, region: "CN", label: "中国大陆 · " + name, labelEn: "Mainland China · " + city,
      scope: "city", live: false, asOf, source, sources, computer, paper: []
    });
  }

  // IDP lists the first page of sessions only. Keep dated, public snapshots
  // for offline use. The Worker refreshes only the selected location.
  const idp = [
    ["kr-seoul", "韩国 · 首尔", "Korea · Seoul", "Asia/Seoul", "https://ieltskorea.org/korea/test-dates/seoul", "2026-12-28 2026-12-29 2026-12-30 2026-12-31 2027-01-01 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-06 2027-01-07 2027-01-08 2027-01-09 2027-01-10 2027-01-14 2027-01-16 2027-01-21 2027-01-23 2027-01-24 2027-01-28 2027-01-30 2027-01-31 2027-02-04 2027-02-11 2027-02-14 2027-02-20 2027-02-21 2027-02-27 2027-03-06 2027-03-07 2027-03-14 2027-03-20 2027-03-27 2027-03-28"],
    ["kr-busan", "韩国 · 釜山", "Korea · Busan", "Asia/Seoul", "https://ieltskorea.org/korea/test-dates/busan", "2027-01-03 2027-01-09 2027-01-10 2027-01-16 2027-01-17 2027-01-23 2027-01-24 2027-01-30 2027-01-31 2027-02-13 2027-02-14 2027-02-20 2027-02-21"],
    ["kr-incheon-songdo", "韩国 · 仁川松岛", "Korea · Incheon Songdo", "Asia/Seoul", "https://ieltskorea.org/korea/test-dates/incheon-songdo", "2027-01-16 2027-01-30 2027-02-20 2027-02-27"],
    ["kr-daejeon", "韩国 · 大田", "Korea · Daejeon", "Asia/Seoul", "https://ieltskorea.org/korea/test-dates/daejeon", "2027-01-17 2027-01-24 2027-02-14 2027-02-28 2027-03-07 2027-03-28"],
    ["kr-daegu", "韩国 · 大邱", "Korea · Daegu", "Asia/Seoul", "https://ieltskorea.org/korea/test-dates/daegu", "2027-01-31 2027-02-14 2027-02-28 2027-03-14 2027-03-28"],
    ["tw-taipei", "中国台湾 · 台北", "Taiwan · Taipei", "Asia/Taipei", "https://ielts.idp.com/taiwan/test-dates/taipei/en-gb", "2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-07 2027-01-08 2027-01-09 2027-01-10 2027-01-11 2027-01-12 2027-01-14 2027-01-16 2027-01-17 2027-01-18"],
    ["tw-taichung", "中国台湾 · 台中", "Taiwan · Taichung", "Asia/Taipei", "https://ielts.idp.com/taiwan/test-dates/taichung/en-gb", "2027-01-09 2027-01-14 2027-01-16 2027-01-19 2027-01-23 2027-01-24 2027-01-26 2027-01-30 2027-01-31 2027-02-02 2027-02-13 2027-02-16 2027-02-18 2027-02-20 2027-02-23 2027-02-25 2027-02-27 2027-03-02 2027-03-04 2027-03-06 2027-03-09 2027-03-11 2027-03-13 2027-03-16"],
    ["tw-tainan", "中国台湾 · 台南", "Taiwan · Tainan", "Asia/Taipei", "https://ielts.idp.com/taiwan/test-dates/tainan/en-gb", "2027-01-21 2027-01-28 2027-01-31 2027-02-18 2027-02-25 2027-03-04 2027-03-11 2027-03-18 2027-03-25 2027-03-28 2027-04-01 2027-04-08 2027-04-15 2027-04-22 2027-04-25 2027-04-29"],
    ["tw-kaohsiung", "中国台湾 · 高雄", "Taiwan · Kaohsiung", "Asia/Taipei", "https://ielts.idp.com/taiwan/test-dates/kaohsiung/en-gb", "2027-01-08 2027-01-22 2027-01-23 2027-01-24 2027-01-30 2027-02-12 2027-02-13 2027-02-19 2027-03-05 2027-03-12 2027-03-19 2027-03-26 2027-04-02 2027-04-09 2027-04-16 2027-04-23 2027-04-30 2027-05-07 2027-05-14 2027-05-21 2027-05-28 2027-06-04 2027-06-11"],
    ["jp-tokyo", "日本 · 东京", "Japan · Tokyo", "Asia/Tokyo", "https://ieltsjp.com/japan/test-dates/tokyo/en-gb", "2027-01-06 2027-01-08 2027-01-10 2027-01-11 2027-01-12 2027-01-13 2027-01-14 2027-01-15 2027-01-16 2027-01-17 2027-01-18 2027-01-19 2027-01-20 2027-01-21"],
    ["jp-osaka", "日本 · 大阪", "Japan · Osaka", "Asia/Tokyo", "https://ieltsjp.com/japan/test-dates/osaka/en-gb", "2027-01-09 2027-01-10 2027-01-11 2027-01-12 2027-01-13 2027-01-14 2027-01-15 2027-01-16 2027-01-17 2027-01-18 2027-01-19 2027-01-20 2027-01-21 2027-01-22 2027-01-23 2027-01-24 2027-01-25 2027-01-26 2027-01-27"],
    ["jp-kyoto", "日本 · 京都", "Japan · Kyoto", "Asia/Tokyo", "https://ieltsjp.com/japan/test-dates/kyoto/en-gb", "2027-01-09 2027-01-10 2027-01-11 2027-01-16 2027-01-17 2027-01-19 2027-01-23 2027-01-24 2027-01-28 2027-01-30 2027-01-31 2027-02-04 2027-02-06 2027-02-07"],
    ["sg-singapore", "新加坡", "Singapore", "Asia/Singapore", "https://ielts.idp.com/singapore/test-dates/singapore/en-gb", "2026-12-29 2026-12-30 2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-06 2027-01-07"],
    ["th-bangkok", "泰国 · 曼谷", "Thailand · Bangkok", "Asia/Bangkok", "https://ielts.idp.com/thailand/test-dates/bangkok", "2026-12-29 2026-12-30 2027-01-04 2027-01-05 2027-01-06 2027-01-07"],
    ["th-chiang-mai", "泰国 · 清迈", "Thailand · Chiang Mai", "Asia/Bangkok", "https://ielts.idp.com/thailand/test-dates/chiang-mai", "2027-01-03 2027-01-09 2027-01-10 2027-01-16 2027-01-17 2027-01-23 2027-01-24 2027-01-30 2027-01-31 2027-02-06 2027-02-07 2027-02-13 2027-02-14 2027-02-20"],
    ["th-phuket", "泰国 · 普吉", "Thailand · Phuket", "Asia/Bangkok", "https://ielts.idp.com/thailand/test-dates/phuket", "2027-01-09 2027-01-10 2027-01-16 2027-01-17 2027-01-23 2027-01-24 2027-01-30 2027-01-31 2027-02-06 2027-02-13 2027-02-20 2027-02-27 2027-03-06 2027-03-13 2027-03-20 2027-03-27 2027-04-03 2027-04-04 2027-04-10 2027-04-17 2027-04-18 2027-04-24 2027-04-25 2027-05-01"],
    ["my-kualalumpur", "马来西亚 · 吉隆坡", "Malaysia · Kuala Lumpur", "Asia/Kuala_Lumpur", "https://ielts.idp.com/malaysia/test-dates/kualalumpur", "2026-12-29 2026-12-30 2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-06 2027-01-07 2027-01-08 2027-01-09 2027-01-10 2027-01-11 2027-01-12 2027-01-13 2027-01-14 2027-01-15 2027-01-16"],
    ["my-penang", "马来西亚 · 槟城", "Malaysia · Penang", "Asia/Kuala_Lumpur", "https://ielts.idp.com/malaysia/test-dates/penang", "2026-12-30 2026-12-31 2027-01-02 2027-01-05 2027-01-07 2027-01-08 2027-01-09 2027-01-10 2027-01-13 2027-01-14 2027-01-15 2027-01-16 2027-01-20 2027-01-21"],
    ["my-johorbahru", "马来西亚 · 新山", "Malaysia · Johor Bahru", "Asia/Kuala_Lumpur", "https://ielts.idp.com/malaysia/test-dates/johorbahru", "2027-01-05 2027-01-06 2027-01-09 2027-01-10 2027-01-11 2027-01-12 2027-01-13 2027-01-16 2027-01-17 2027-01-20 2027-01-23 2027-01-24 2027-01-25 2027-01-26 2027-01-27 2027-01-30 2027-01-31 2027-02-01 2027-02-02 2027-02-03 2027-02-10 2027-02-13"],
    ["au-sydney", "澳大利亚 · 悉尼", "Australia · Sydney", "Australia/Sydney", "https://ielts.com.au/australia/test-dates/sydney", "2026-12-28 2026-12-29 2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-06 2027-01-07"],
    ["au-melbourne", "澳大利亚 · 墨尔本", "Australia · Melbourne", "Australia/Melbourne", "https://ielts.com.au/australia/test-dates/melbourne", "2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-06"],
    ["au-brisbane", "澳大利亚 · 布里斯班", "Australia · Brisbane", "Australia/Brisbane", "https://ielts.com.au/australia/test-dates/brisbane", "2026-12-30 2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-06 2027-01-07 2027-01-08 2027-01-09"],
    ["au-adelaide", "澳大利亚 · 阿德莱德", "Australia · Adelaide", "Australia/Adelaide", "https://ielts.com.au/australia/test-dates/adelaide", "2027-01-03 2027-01-05 2027-01-07 2027-01-08 2027-01-09 2027-01-10 2027-01-12 2027-01-14 2027-01-15 2027-01-16 2027-01-17 2027-01-19 2027-01-21 2027-01-22 2027-01-23"],
    ["au-perth", "澳大利亚 · 珀斯", "Australia · Perth", "Australia/Perth", "https://ielts.com.au/australia/test-dates/perth", "2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-07 2027-01-08 2027-01-09 2027-01-10 2027-01-11 2027-01-12 2027-01-13 2027-01-14 2027-01-15"],
    ["nz-auckland", "新西兰 · 奥克兰", "New Zealand · Auckland", "Pacific/Auckland", "https://ielts.co.nz/newzealand/test-dates/auckland", "2026-12-29 2026-12-30 2027-01-03 2027-01-04 2027-01-05 2027-01-06 2027-01-07 2027-01-08 2027-01-09"],
    ["ca-toronto", "加拿大 · 多伦多", "Canada · Toronto", "America/Toronto", "https://ielts.idp.com/canada/test-dates/toronto", "2027-01-02 2027-01-03 2027-01-04 2027-01-05"],
    ["ca-vancouver", "加拿大 · 温哥华", "Canada · Vancouver", "America/Vancouver", "https://ielts.idp.com/canada/test-dates/vancouver", "2026-12-30 2026-12-31 2027-01-02 2027-01-03 2027-01-06 2027-01-07 2027-01-08 2027-01-09"],
    ["ca-montreal", "加拿大 · 蒙特利尔", "Canada · Montreal", "America/Toronto", "https://ielts.idp.com/canada/test-dates/montreal", "2026-12-29 2026-12-30 2026-12-31 2027-01-02 2027-01-03 2027-01-05 2027-01-06"],
    ["ca-ottawa", "加拿大 · 渥太华", "Canada · Ottawa", "America/Toronto", "https://ielts.idp.com/canada/test-dates/ottawa", "2027-01-07 2027-01-10 2027-01-13 2027-01-14 2027-01-16 2027-01-17 2027-01-20 2027-01-22 2027-01-24 2027-01-27 2027-01-28 2027-01-30 2027-01-31 2027-02-03 2027-02-04"],
    ["ca-calgary", "加拿大 · 卡尔加里", "Canada · Calgary", "America/Edmonton", "https://ielts.idp.com/canada/test-dates/calgary", "2026-12-30 2026-12-31 2027-01-02 2027-01-03 2027-01-04 2027-01-05"]
  ];
  for (const [id, label, labelEn, timeZone, source, dates] of idp) {
    locations.push({
      id, region: id.slice(0, 2).toUpperCase(), label, labelEn, timeZone,
      source, scope: "city", live: true, asOf, computer: dates.split(" "), paper: []
    });
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { locations };
  if (typeof window !== "undefined") window.IELTSDates = { locations };
})();
