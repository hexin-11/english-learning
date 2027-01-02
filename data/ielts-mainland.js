/* Mainland IELTS Academic venues. A venue's presence in an official directory
   does not establish its future dates, test times or remaining availability. */
(function () {
  "use strict";

  const press = "https://www.chinaielts.org/press-office/";
  const directory = press + "dec-late-available-ielts-seats";
  const additions = press + "dec-chengdu-foshan-increase-ielts-seats";
  const xjtlu = "https://www.xjtlu.edu.cn/wp-content/uploads/2026/12/IELTS-2027-CN.pdf";
  // https://www.xjtlu.edu.cn/zh/about/test-centres/ identifies this PDF
  // specifically as 西交利物浦大学考点2027雅思考试日程, not just a city plan.
  const dates = (month, days) => days.map(day => "2027-" + month + "-" + String(day).padStart(2, "0"));
  const xjtluDates = [
    ...dates("01", [5,6,7,8,9,10,12,13,14,15,16,17,19,20,21,22,23,24,25,26,27,28,29,30,31]),
    ...dates("02", [1,15,16,17,18,19,20,21,23,24,25,26,27,28]),
    ...dates("03", [1,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,23,24,25,26,27,28,29,30,31])
  ];

  // The regular IELTS list in BC's December bulletin is separate from UKVI.
  // Retain names from that list without carrying December availability forward.
  const centres = {
    beijing: [
      ["ruc", "中国人民大学", "Renmin University of China"],
      ["cnu", "首都师范大学", "Capital Normal University"],
      ["bit", "北京理工大学", "Beijing Institute of Technology"],
      ["bfsu", "北京外国语大学", "Beijing Foreign Studies University"],
      ["bc", "British Council 北京雅思机考考点", "British Council Beijing"],
      ["uibe", "对外经济贸易大学", "University of International Business and Economics"],
      ["jhsd", "British Council 北京嘉华世达（崇文门）", "British Council Beijing Jia Hua Shi Da (Chongwenmen)"],
      ["royal", "北京王府学校", "Beijing Royal School"],
      ["guomao", "北京 BC 雅思机考考试中心国贸商圈考场", "British Council Beijing Guomao"]
    ],
    shanghai: [
      ["sspu-jingan", "上海第二工业大学（静安）", "Shanghai Polytechnic University, Jing'an Campus"],
      ["shu", "上海大学", "Shanghai University"],
      ["bc", "British Council 上海雅思机考考点", "British Council Shanghai"],
      ["tianhua", "天华学院（上海）", "Tianhua College (Shanghai)"],
      ["shupl", "上海政法学院", "Shanghai University of Political Science and Law"],
      ["sspu-pudong", "上海第二工业大学（浦东）", "Shanghai Polytechnic University, Pudong Campus"],
      ["shnu", "上海师范大学", "Shanghai Normal University"],
      ["sufe", "上海财经大学（纪念路校区）", "Shanghai University of Finance and Economics, Jinian Road Campus"]
    ],
    guangzhou: [
      ["gdipt", "广东轻工职业技术大学", "Guangdong Industry Polytechnic University"],
      ["gdufs", "广东外语外贸大学", "Guangdong University of Foreign Studies"],
      // The 2027 calendar on this college's website names Guangzhou only.
      ["zhku", "仲恺农业工程学院", "Zhongkai University of Agriculture and Engineering", "https://ielts.zhku.edu.cn/info/1016/2945.htm"],
      ["scut", "华南理工大学", "South China University of Technology"],
      ["bc", "British Council 广州雅思机考考点", "British Council Guangzhou"]
    ],
    shenzhen: [
      ["seg", "深圳赛格", "Shenzhen SEG"],
      ["whu", "武汉大学深圳研究院", "Wuhan University Shenzhen Institute"],
      ["szu", "深圳大学（粤海校区）", "Shenzhen University, Yuehai Campus"]
    ],
    suzhou: [
      ["suda", "苏州大学（北校区）", "Soochow University, North Campus"],
      ["xjtlu", "西交利物浦大学", "Xi'an Jiaotong-Liverpool University", xjtlu, xjtluDates]
    ],
    nanjing: [
      ["nuist", "南京信息工程大学", "Nanjing University of Information Science and Technology"],
      ["njfu", "南京林业大学", "Nanjing Forestry University"],
      ["jscm", "江苏传媒学校", "Jiangsu Media School"],
      ["zj", "南京理工大学紫金学院", "Zijin College, Nanjing University of Science and Technology"],
      ["nuaa", "南京航空航天大学", "Nanjing University of Aeronautics and Astronautics"]
    ],
    taiyuan: [
      ["sxufe", "山西财经大学", "Shanxi University of Finance and Economics"],
      ["tyut", "太原理工大学", "Taiyuan University of Technology"]
    ],
    dalian: [
      ["dufe", "东北财经大学", "Dongbei University of Finance and Economics"],
      ["die", "大连教育学院", "Dalian Education University"]
    ],
    wuhan: [
      ["heiec", "湖北省教育对外交流服务中心", "Hubei Education International IOC Test Centre"],
      ["nwc", "武汉新世界中心", "Wuhan New World Centre"]
    ],
    jinan: [
      ["sdufe", "山东财经大学", "Shandong University of Finance and Economics"],
      ["qlu", "齐鲁工业大学", "Qilu University of Technology"],
      ["sdu", "山东大学", "Shandong University"]
    ],
    changsha: [
      ["ivc", "保险职业学院（长沙）", "Insurance Professional College (Changsha)"],
      ["hnou", "湖南开放大学", "Hunan Open University"]
    ],
    hangzhou: [
      ["zju", "浙江大学", "Zhejiang University"],
      ["hdu", "杭州电子科技大学", "Hangzhou Dianzi University"],
      ["zjzs", "浙江省教育考试院", "Zhejiang Education Examinations Authority"],
      ["zust", "浙江科技大学", "Zhejiang University of Science and Technology"]
    ],
    changzhou: [["cczu", "常州大学", "Changzhou University"]],
    ningbo: [
      ["nbu", "宁波大学", "Ningbo University"],
      ["huamao", "宁波华茂外国语学校", "Ningbo Huamao Foreign Language School"]
    ],
    chongqing: [
      ["bc", "British Council 重庆雅思机考考点", "British Council Chongqing"],
      ["cqu", "重庆大学虎溪校区", "Chongqing University, Huxi Campus"],
      ["sisu", "四川外国语大学", "Sichuan International Studies University"]
    ],
    xuzhou: [["cumt", "中国矿业大学", "China University of Mining and Technology"]],
    hohhot: [["imnu", "内蒙古师范大学", "Inner Mongolia Normal University"]],
    shijiazhuang: [["hebi", "河北工业职业技术大学", "Hebei Vocational University of Industry and Technology"]],
    qingdao: [
      ["qdu", "青岛大学", "Qingdao University"],
      ["ouc", "中国海洋大学", "Ocean University of China"]
    ],
    xian: [
      ["nwpu", "西北工业大学", "Northwestern Polytechnical University"],
      ["snnu", "陕西师范大学（长安校区）", "Shaanxi Normal University, Chang'an Campus"],
      ["xjtu", "西安交通大学", "Xi'an Jiaotong University"]
    ],
    changchun: [["ccut", "长春工业大学", "Changchun University of Technology"]],
    shenyang: [
      ["lnu", "辽宁大学（蒲河校区）", "Liaoning University, Puhe Campus"],
      ["synu", "沈阳师范大学", "Shenyang Normal University"]
    ],
    hefei: [
      ["ahou", "安徽开放大学", "Anhui Open University"],
      ["hfut", "合肥工业大学", "Hefei University of Technology", press + "hefei-new-test-centre"]
    ],
    yangzhou: [["yzu", "扬州大学", "Yangzhou University"]],
    nanchang: [
      ["ncu", "南昌大学", "Nanchang University"],
      ["jxufe", "江西财经大学", "Jiangxi University of Finance and Economics"]
    ],
    harbin: [
      ["hlju", "黑龙江大学", "Heilongjiang University"],
      ["hrbeu", "哈尔滨工程大学", "Harbin Engineering University"]
    ],
    lanzhou: [["nwnu", "西北师范大学", "Northwest Normal University"]],
    xiamen: [
      ["xmu", "厦门大学", "Xiamen University"],
      ["xmut", "厦门理工学院（集美校区）", "Xiamen University of Technology, Jimei Campus"]
    ],
    zhuhai: [["bnbu", "北京师范大学-香港浸会大学联合国际学院", "Beijing Normal-Hong Kong Baptist University (BNBU)", "https://ielts.org/test-centres/beijing-normal-hong-kong-baptist-university-bnbu"]],
    wenzhou: [["wzbc", "浙江省教育考试院（温州商学院）", "Zhejiang Education Examinations Authority, Wenzhou Business College"]],
    zhengzhou: [
      ["zua", "郑州航空工业管理学院", "Zhengzhou University of Aeronautics"],
      ["zzuli", "郑州轻工业大学", "Zhengzhou University of Light Industry"]
    ],
    wuxi: [["wxou", "无锡开放大学", "Wuxi Open University"]],
    haikou: [["hainu", "海南大学", "Hainan University"]],
    tianjin: [
      ["hebut", "河北工业大学（红桥校区）", "Hebei University of Technology, Hongqiao Campus"],
      ["tju", "天津大学（卫津路校区）", "Tianjin University, Weijin Road Campus"]
    ],
    zhenjiang: [["ujs", "江苏大学", "Jiangsu University"]],
    nanning: [["gxu", "广西大学", "Guangxi University"]],
    nantong: [["jsbc", "江苏商贸职业学院", "Jiangsu College of Commerce"]],
    fuzhou: [["fjea", "福建省教育国际交流协会", "Fujian Education Association for International Exchange"]],
    chengdu: [
      ["uestc", "电子科技大学", "University of Electronic Science and Technology of China"],
      ["scu", "四川大学", "Sichuan University"],
      ["swufe", "西南财经大学", "Southwestern University of Finance and Economics"],
      ["cdu", "成都大学", "Chengdu University", additions]
    ],
    foshan: [["desheng", "广东顺德德胜学校", "Guangdong Shunde Desheng School", additions]],
    kunming: [["ynufe", "云南财经大学", "Yunnan University of Finance and Economics"]],
    kaifeng: [["henu", "河南大学", "Henan University"]]
  };

  const venues = Object.entries(centres).flatMap(([city, rows]) => rows.map(
    ([slug, label, labelEn, source = directory, computer = []]) => ({
      id: "cn-" + city + "-" + slug, cityId: "cn-" + city, label, labelEn,
      source, bookingUrl: "https://ielts.neea.cn/", provider: "bc",
      bookingOnly: !computer.length, computer, paper: [], asOf: "2027-01-02"
    })
  ));
  // https://ielts.org/test-centres?city=all&country=chn&expanded=true
  // Each linked page offers IELTS on computer Academic. IDP's booking
  // service and BC's NEEA flow are separate, even within the same city.
  const idp = [
    ["beijing", "haidian", "北京海淀", "Beijing Haidian"],
    ["shanghai", "yangpu", "上海杨浦", "Shanghai Yangpu"],
    ["shanghai", "xuhui", "上海徐汇", "Shanghai Xuhui"],
    ["guangzhou", "tianhe", "广州天河", "Guangzhou Tianhe"],
    ["shenzhen", "futian", "深圳福田", "Shenzhen Futian"],
    ["suzhou", "wuzhong", "苏州吴中", "Suzhou Wuzhong"],
    ["suzhou", "wujiang", "苏州吴江", "Suzhou Wujiang"],
    ["nanjing", "qinhuai", "南京秦淮", "Nanjing Qinhuai"],
    ["nanjing", "nju", "南大", "Nanjing University"],
    ["sanya", "yazhou-bay", "三亚崖州湾", "Sanya Yazhou Bay"],
    ["wuhan", "wuchang", "武汉武昌", "Wuhan Wuchang"],
    ["wuhan", "jianghan", "武汉江汉", "Wuhan Jianghan"],
    ["jinan", "lixia", "济南历下", "Jinan Lixia"],
    ["changsha", "furong", "长沙芙蓉", "Changsha Furong"],
    ["hangzhou", "gongshu", "杭州拱墅", "Hangzhou Gongshu"],
    ["changzhou", "zhonglou", "常州钟楼", "Changzhou Zhonglou"],
    ["ningbo", "haishu", "宁波海曙", "Ningbo Haishu"],
    ["chongqing", "liangjiang-new-area", "重庆两江新区", "Chongqing Liangjiang New Area"],
    ["xuzhou", "quanshan", "徐州泉山", "Xuzhou Quanshan"],
    ["shijiazhuang", "changan", "石家庄长安", "Shijiazhuang Chang'an"],
    ["qingdao", "shinan", "青岛市南", "Qingdao Shinan"],
    ["xian", "yanta", "西安雁塔", "Xi'an Yanta"],
    ["shenyang", "huanggu", "沈阳皇姑", "Shenyang Huanggu"],
    ["hefei", "shushan", "合肥蜀山", "Hefei Shushan"],
    ["zhengzhou", "zhengdong", "郑州郑东", "Zhengzhou Zhengdong"],
    ["wuxi", "xinwu", "无锡新吴", "Wuxi Xinwu"],
    ["tianjin", "tiangong-university", "天津工业大学", "Tianjin Tiangong University"],
    ["nantong", "chongchuan", "南通崇川", "Nantong Chongchuan"],
    ["fuzhou", "gulou", "福州鼓楼", "Fuzhou Gulou"],
    ["chengdu", "wuhou", "成都武侯", "Chengdu Wuhou"]
  ];
  for (const [city, district, name, nameEn] of idp) {
    venues.push({
      id: "cn-" + city + "-idp-" + district, cityId: "cn-" + city,
      label: "IDP 雅思" + name + "考点", labelEn: "IDP IELTS China " + nameEn,
      source: "https://www.idpielts.cn/test-dates/",
      bookingUrl: "https://sign.idpielts.cn/kaoshibaoming/", provider: "idp",
      live: true, feed: "idp-cn", computer: [], paper: [], asOf: "2027-01-02"
    });
  }
  const cities = [{
    id: "cn-sanya", region: "CN", label: "中国大陆 · 三亚", labelEn: "Mainland China · Sanya",
    scope: "city", provider: "idp", live: false, asOf: "2027-01-02",
    source: "https://www.idpielts.cn/test-dates/", bookingUrl: "https://sign.idpielts.cn/kaoshibaoming/",
    computer: [], paper: []
  }];
  const catalogue = { cities, venues };
  if (typeof window !== "undefined") window.IELTSMainland = catalogue;
  if (typeof module !== "undefined") module.exports = catalogue;
})();
