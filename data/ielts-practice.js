// Public IELTS sample references and answer keys. The papers and recordings stay on the official sites.
// Question numbers and PDF page numbers match the originals. Members of a group can be answered in any order.
(function () {
  "use strict";
  const sets = [];
  const sources = {
    "academic-test": "https://ielts.org/take-a-test/preparation-resources/sample-test-questions/academic-test",
    "general-training-test": "https://ielts.org/take-a-test/preparation-resources/sample-test-questions/general-training-test",
    "th-l": "https://ielts.idp.com/thailand/prepare/article-free-listening-practice-questions",
    "th-s": "https://ielts.idp.com/thailand/prepare/article-free-speaking-practice-questions",
    "th-aw": "https://ielts.idp.com/thailand/prepare/article-academic-writing-free-practice-questions",
    "th-gr": "https://ielts.idp.com/thailand/prepare/article-general-training-reading-free-practice-questions",
    "idp-th": "https://ielts.idp.com/thailand/prepare/article-academic-reading-free-practice-questions",
    "idp-am": "https://ielts.idp.com/mauritius/prepare/ielts-academic-practice-test",
    "idp-gt": "https://ielts.idp.com/mauritius/prepare/ielts-general-training-practice-tests",
  };
  const academicReading = "https://ielts.org/cdn/Sample-tests/ielts-academic-reading-sample-tasks-2023.pdf";
  const generalReading = "https://ielts.org/cdn/Sample-tests/ielts-general-reading-sample-tasks-2023.pdf";
  const academicWriting = "https://ielts.org/cdn/Sample-tests/ielts-academic-writing-sample-tasks-2023.pdf";
  const generalWriting = "https://ielts.org/cdn/Sample-tests/ielts-general-training-writing-sample-tasks-2023.pdf";
  const academicAnswers = "https://assets.ctfassets.net/unrdeg6se4ke/SnTIg2ofpuiCXX1OIWl33/0089c060460d5adb8115d31afc9aa605/Academic-Reading-Answer-Key.pdf";

  function add(id, skill, module, title, topic, source, pdf, page, endPage, answerUrl, answerPage, questions, audio) {
    sets.push({
      id, title, topic, skill, module, source: sources[source], pdf, page, endPage,
      answerUrl: answerUrl || pdf, answerPage, questions, ...(audio ? { audio } : {})
    });
  }

  function keys(first, entries, groups = {}) {
    return entries.map((entry, i) => {
      const number = String(first + i);
      const answers = Array.isArray(entry) ? entry : [entry];
      return { number, answers, ...(groups[number] ? { group: groups[number] } : {}) };
    });
  }

  // The key uses parentheses for optional terms. Accept equivalent unit spellings too.
  function phrases(...parts) {
    const options = parts.reduce((result, words) =>
      result.flatMap(prefix => words.map(word => [prefix, word].filter(Boolean).join(" "))), [""]);
    return [...new Set(options)];
  }

  const width = [
    ...phrases(["0.75", "¾", "3/4"], ["m", "metres", "meters", "metre", "meter"], ["", "wide"]),
    ...phrases(["0.75m", "¾m", "3/4m", "75 cm", "75cm", "75 cms", "75cms"], ["", "wide"]),
    ...phrases(["three quarters", "three-quarters", "three quarter", "three-quarter"],
      ["", "of", "a", "of a"], ["metre", "meter"], ["", "wide"])
  ];
  const height = [
    ...phrases(["0.5", "½", "1/2"], ["m", "metres", "meters", "metre", "meter"], ["", "high", "deep"]),
    ...phrases(["0.5m", "½m", "1/2m", "50 cm", "50cm", "50 cms", "50cms"], ["", "high", "deep"]),
    ...phrases(["half", "a half"], ["a", ""], ["metre", "meter"], ["", "high", "deep"])
  ];

  // Listening, common to both modules.
  add("l01", "listening", "shared", "表单填空", "国际搬家询价", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/5uMqncuUdZXWLtAH4LOilw/db45cbcc0a8fc8c67bc00700593baa36/Listening_Sample_Task_Form_Completion.pdf", 1, 1,
    null, 4,
    keys(1, [
      "Mkere", "Westall", ["BS8 9PU", "BS89PU"], width, height,
      ["books", "some books"], ["toys", "some toys"], ["1,700", "1700"]
    ], { 6: "contents", 7: "contents" }),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-1-form-completion.mp3");

  add("l02", "listening", "shared", "单选题", "运输保险", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/3kO4k7VNhoEFzymEJ5QZPT/f737e633edb5ce4e985d2f5b289ed1ea/Listening_Sample_Task_Multiple_Choice.pdf", 1, 1,
    null, 3,
    keys(9, ["C", "A"]),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-2-multiple-choice.mp3");

  add("l03", "listening", "shared", "简答题", "在国外结交朋友", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/2GT4dadhQO3lplnu0DTmti/0f3e841750e408a6481547845adc5280/Listening_Sample_Task_Short_Answer_1.pdf", 1, 1,
    null, 3,
    keys(11, [
      "language", "customs", ["music", "music groups"], ["local history", "local history groups"],
      phrases(["", "the"], ["", "public"], ["library", "libraries"]), ["town hall", "the town hall"]
    ], { 11: "factors", 12: "factors", 13: "groups", 14: "groups", 15: "places", 16: "places" }),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-3-short-answer-questions.mp3");

  add("l04", "listening", "shared", "句子填空", "开放大学的学习经历", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/7tQdqgYize8c9zvN9qXHuG/6f5b27dd92e4fa2358fc0d70b382ebbb/Listening_Sample_Task_Sentence_Completion.pdf", 1, 1,
    null, 3,
    keys(27, ["motivation", ["time management", "time-management"], "modules", ["summer school", "summer schools"]]),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-4-sentence-completion.mp3");

  add("l05", "listening", "shared", "匹配题", "大学选修课程", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/6w1NxvekWXmQVefHoMQbYX/836df70e5c5e0b8f2e48a08152d3079a/Listening_Sample_Task_Matching_1.pdf", 1, 1,
    null, 4,
    keys(21, ["C", "A", "B", "B", "C"]),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-5-matching.mp3");

  add("l06", "listening", "shared", "匹配题", "酒店特色", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/1Y8yEsbcjdtW2uH1c4prLO/abadb827c749ab86c7d1c7df13a1e60b/Listening_Sample_Task_Matching_2.pdf", 1, 1,
    null, 3,
    keys(1, ["E", "B", "C", "A"]),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-6-matching.mp3");

  add("l07", "listening", "shared", "地图标注", "市图书馆布局", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/2hqIorLXrUXsplSMIt5XN/df4cbae1249423f89354d645b1517774/Listening_Sample_Task_Plan_Map_Diagram_Labelling.pdf", 1, 1,
    null, 3,
    keys(11, ["H", "G", "D", "B", "F"]),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-7-plan-map-diagram-labelling.mp3");

  add("l08", "listening", "shared", "笔记与表格填空", "国家艺术中心", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/3mKc2A7p3MjWj2owqivnz/fe0db27f57e662e66315ba770f028a1f/Listening_Sample_Task_Note_Completion.pdf", 1, 2,
    "https://assets.ctfassets.net/unrdeg6se4ke/5mdRn9lGibK4JvuS9n4qQJ/53830f121e8e6ee3577288384bc339a8/answers-listening-section2-sampleb.pdf", 1,
    keys(11, [
      ["classical music", "classical music concerts", "classical concerts", "music concerts", "concerts"],
      ["bookshop", "bookstore", "a bookshop", "a bookstore"], "planned", ["1983", "1980s", "the 1980s"],
      ["City Council", "the City Council"], "363", ["Garden Hall", "the Garden Hall"], "Three Lives", "£4.50", "Faces of China"
    ]),
    "https://ielts.org/cdn/Sample-tests/Listening/ielts-listening-sample-task-8-note-completion.mp3");

  add("l09", "listening", "shared", "综合题", "海洋浮标研究项目", "th-l",
    "https://assets.ctfassets.net/unrdeg6se4ke/4dG7lp7gFMFhqoJYcsVhbv/67e8ac17522ad4acfde924d7b59b8f8c/Listening_Sample_Task_Short_Answer_2.pdf", 1, 3,
    "https://assets.ctfassets.net/unrdeg6se4ke/6of8iyAD77JHoF4B8O4rNc/13e5a3a678ccf9fc8eeb006701b73e67/Free_practice_test_-_Listening_-_Diagram_label_completion_-_Sample_task___Answer_key_-_Global.pdf", 4,
    keys(21, [
      "cigar", ["13 countries", "13 different countries"], ["activated", "is activated"],
      phrases(["", "average"], ["", "around", "about", "approximately"], ["50"], ["kilometres", "kilometers"]),
      [
        ...phrases(["", "water", "ocean", "sea"], ["temperature"], ["", "change", "changes"]),
        "change in temperature", "changes in temperature", "temperature of water", "temperature of ocean", "temperature of sea"
      ],
      "A", "C", "A", "B", "C"
    ]),
    "https://downloads.ctfassets.net/unrdeg6se4ke/3dKcbOPAu3EpCwDtBs2e3d/bfc0c6868a8d8ca41c0caddc05f997c4/Audio_-_Free_practice_test_-_Listening_-_Short_answer_questions_-_Sample_2.mp3");

  // Academic Reading.
  add("a01", "reading", "academic", "单选题", "不同年龄员工的职业发展", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/55bd5I1To9BfQ4jIMAaIXE/12c62a716563f5c823c45afe9e16b3f6/Free_practice_test_-_Academic_Reading_-_Multiple_Choice_one_answer_-_Sample_Task_-_Global.pdf", 1, 2,
    "https://assets.ctfassets.net/unrdeg6se4ke/50gWjpv1iNonYRJ3SB0Fdi/36fd8defb1111a0dda7022978233381d/Free_practice_-_Academic_Reading_-_Multiple_Choice_one_answer_-_Sample_Answers-_Global.pdf", 1,
    keys(1, ["A", "C", "D", "B"]));

  add("a02", "reading", "academic", "多选题", "不同年龄员工的优势和不足", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/38XAzSmagUSUzklrFfMlq8/1cadd5a54f0689d9a2c7e8d32be8a409/Academic_Reading_Sample_Task_Multiple_Choice_more_than_one_answer__Task.pdf", 1, 2,
    "https://assets.ctfassets.net/unrdeg6se4ke/1DJpRH6CJS5CW518KCaooJ/482b87e3a19f63b9edc5310a9eee52ac/Academic_20Reading_20Sample_20Task_20Multiple_20Choice_20more_20than_20one_20answer_20_20Answers.pdf", 1,
    keys(1, ["B", "G", "C", "E"], { 1: "older", 2: "older", 3: "younger", 4: "younger" }));

  add("a03", "reading", "academic", "信息判断", "居里夫人的生平", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/6ShjaaN18DyltIWohqOct0/95aa48425a109fbd9c3531ab0a99964f/Academic_20Reading_20Sample_20Task_20Identifying_20Information_20True_20False_20Not_20Given_20_20Task.pdf", 1, 2,
    "https://assets.ctfassets.net/unrdeg6se4ke/5MtPyxsVrJhFDCV0nq0KpF/727b82baa361e38b8b9f97a56085b825/Academic_20Reading_20Sample_20Task_20Identifying_20Information_20True_20False_20Not_20Given_20_20Answers.pdf", 1,
    keys(1, ["FALSE", "NOT GIVEN", "TRUE"]));

  add("a04", "reading", "academic", "作者观点判断", "尼古丁的作用", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/tNRVmDVPI8UMu1sCV7zFM/c97c514d9997f13dd25f926747bb70a8/acreadingidentifyingwritersviews.pdf", 1, 3,
    null, 4,
    keys(4, ["NO", "NOT GIVEN", "YES", "NOT GIVEN"]));

  add("a05", "reading", "academic", "匹配标题", "交通拥堵的物理学原理", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/1KJrgOdCBETbB3ZPTsKZYh/39709cd006d3920b0821ad16463af96f/Free_practice_test_-_Academic_Reading_-_Matching_Headings_Task_-_Sample_Task__-_Global.pdf", 1, 3,
    academicReading, 18,
    keys(1, ["iii", "viii", "v", "vii"]));

  add("a06", "reading", "academic", "匹配特征", "火箭技术的发展", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/3oVIkwNDU4jN7QGuIQV9Wn/c04724f119970654fce6c256483b0a33/acreadingmatchingfeatures.pdf", 1, 2,
    null, 3,
    keys(7, ["A", "A", "B", "E"]));

  add("a07", "reading", "academic", "摘要选词", "语言的重要性", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/7y9jjQWkvzIbunwdjW3PDq/ba8fd1b71bd21d09710cfa0684377d82/Free_practice_test_-_Academic_Reading_-_Summary_Completion_selecting_from_a_list_of_words_or_phrases_-_Sample_Task_-_Global.pdf", 1, 2,
    academicReading, 40,
    keys(1, ["E", "G", "B", "F"]));

  add("a08", "reading", "academic", "摘要填空", "产品说明与法律用语", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/5cuVZPDwbkwoJctL3Qf4Ry/c76704d4a7afa1215f57bf75b574a2f8/Academic_20Reading_20Sample_20Task_20Summary_20Completion_20selecting_20words_20from_20the_20text_20_20Task.pdf", 1, 2,
    academicAnswers, 8,
    keys(1, ["frustration", "first-time user", "essential", "special knowledge", "legal formulations"]));

  add("a09", "reading", "academic", "流程图填空", "低热量饮食与衰老", "idp-th",
    "https://assets.ctfassets.net/unrdeg6se4ke/2O16B5bg6y9oo4sWIXzUgm/fe5e5588db919650795a7d22fb414a06/Academic_20Reading_20Sample_20Task_20Flowchart_20Completion_20selecting_20words_20from_20the_20text_20_20Task.pdf", 1, 2,
    "https://assets.ctfassets.net/unrdeg6se4ke/2Bn6oKSlHzEpEvVoVdjaDv/bae62b4ca66f86b9a9c076ae6e42e316/Academic_Reading_Sample_Task_Flowchart_Completion_selecting_words_from_the_text_Answers.pdf", 1,
    keys(1, ["glucose", "free radicals", "preservation"]));

  add("a10", "reading", "academic", "表格填空", "蜣螂的生活习性", "idp-am",
    "https://assets.ctfassets.net/unrdeg6se4ke/5eNZr0KesRn6HaBaMRvTNb/eb992ee7fce656677c30b35d8208c9ec/acreadingtablecompletion.pdf", 1, 2,
    null, 3,
    keys(9, [
      "temperate", "early spring", ["two to five", "2-5"], "sub-tropical",
      ["South African tunneling", "South African tunnelling"]
    ]));

  add("a11", "reading", "academic", "单选题", "政府的农业补贴", "idp-am",
    "https://assets.ctfassets.net/unrdeg6se4ke/6Obo0ENVDsAOB0HVx45MWa/e8bda62dbad36c9f1bc7397e8f860cf9/acreadingmultiplechoice.pdf", 1, 2,
    null, 3,
    keys(10, ["C", "B", "D"]));

  add("a12", "reading", "academic", "匹配标题", "政府与环境管理", "idp-am",
    "https://assets.ctfassets.net/unrdeg6se4ke/6UsK3lP6yhRE11Uvh2Va1i/b89b4f806d621d2fbce1b8d5a1eadeaa/acreadingmatchingheadings.pdf", 1, 3,
    null, 4,
    keys(1, ["v", "vii", "ii", "iv", "i"]));

  add("a13", "reading", "academic", "匹配信息", "机动车与环境问题", "idp-am",
    "https://assets.ctfassets.net/unrdeg6se4ke/5SlSP3SEZbaPuatfEvyNQg/58da4a0bcfa5741e1e607c08fe3e0697/acreadingidentifyinginformation.pdf", 1, 4,
    null, 5,
    keys(14, ["C", "F", "E", "H", "A", "D"]));

  add("a14", "reading", "academic", "图示填空", "蜣螂种类", "idp-am",
    "https://assets.ctfassets.net/unrdeg6se4ke/1MfxmE5nkxXRlywexxLIKd/a33be7961287dd7f6d0a8c338a906b36/acreadingdiagramlabelcompletion.pdf", 1, 2,
    null, 3,
    keys(6, ["South African", "French", "Spanish"]));

  add("a15", "reading", "academic", "匹配句尾", "十六世纪伦敦的科学界", "academic-test",
    academicReading, 19, 21,
    null, 22,
    keys(1, ["B", "D", "F"]));

  add("a16", "reading", "academic", "笔记填空", "居里夫人的研究", "academic-test",
    academicReading, 30, 32,
    null, 33,
    keys(1, ["thorium", "pitchblende", "radium", "soldiers", "illness", "neutron"]));

  add("a17", "reading", "academic", "句子填空", "鸟类的起源", "academic-test",
    academicReading, 34, 36,
    null, 37,
    keys(1, ["theropods", "collarbones", "reptile", "similarities", "claw"]));

  add("a18", "reading", "academic", "图示填空", "蔬菜种植与淡水供应", "academic-test",
    academicReading, 44, 45,
    null, 46,
    keys(1, [
      ["hot dry air", "dry hot air"], ["cool moist air", "moist cool air"],
      ["infrared radiation", "infrared light"], ["condenser", "a condenser", "the condenser"],
      ["pure water", "distilled water", "pure distilled water"]
    ]));

  // General Training Reading.
  add("g01", "reading", "general", "简答题", "食品召回通知", "th-gr",
    "https://assets.ctfassets.net/unrdeg6se4ke/5lm8n8dacUfFAGKg36dqK7/6fdb574d353684df718b38c5836234bb/Free_practice_test_-_General_Training_Reading_-_Short_Answer_-_Sample_Task.pdf", 1, 1,
    null, 2,
    keys(4, [
      "pieces of metal", ["the bottom", "on the bottom"], "$5", ["Retailing Manager", "the Retailing Manager"],
      ["$50,000", "$50000"]
    ]));

  add("g02", "reading", "general", "匹配标题", "报纸生产自动化", "th-gr",
    "https://assets.ctfassets.net/unrdeg6se4ke/5elzLRM42IgoUufEGPiQie/f161196df5fa6b9520a15edad4bb94a5/Free_practice_test_-_General_Training_Reading_-_Matching_Headings_-_Sample_Task.pdf", 1, 2,
    null, 3,
    keys(27, ["v", "vii", "iv", "i", "viii", "iii"]));

  add("g03", "reading", "general", "匹配信息", "语言学校广告", "th-gr",
    "https://assets.ctfassets.net/unrdeg6se4ke/2xdgPRzFEBex6lEQHNvTKv/4995646676214f412d4f428d54f98c5b/Free_practice_test_-_General_Training_Reading_-_Matching_Information_-_Sample_Task.pdf", 1, 2,
    null, 3,
    keys(1, ["B", "E", "E", "C", "D", "B", "A", "D"]));

  add("g04", "reading", "general", "匹配特征", "电影发展史", "th-gr",
    "https://assets.ctfassets.net/unrdeg6se4ke/1VJSjlQNIxEM1Sq6QIReo4/55bebc929628bbb85049ac2c79438612/Free_practice_test_-_General_Training_Reading_-_Matching_Features_-_Sample_Task.pdf", 1, 3,
    null, 4,
    keys(34, ["A", "C", "H", "C", "A", "F", "D"]));

  add("g05", "reading", "general", "信息判断", "从伦敦骑行到布莱顿", "th-gr",
    "https://assets.ctfassets.net/unrdeg6se4ke/3RQmYywu8GH9OHXKqGXgTX/4c7cc28949b790af4c9199161acba1bc/Free_practice_test_-_General_Training_Reading_-_Identifying_Information_-_Sample_Task.pdf", 1, 3,
    null, 4,
    keys(1, ["TRUE", "NOT GIVEN", "TRUE", "FALSE", "FALSE", "NOT GIVEN", "FALSE", "TRUE"]));

  add("g06", "reading", "general", "流程图填空", "报纸印刷流程", "th-gr",
    "https://assets.ctfassets.net/unrdeg6se4ke/1ZYjwlJnj7zNkMJRi9I1Hu/4ffacdc97382330a7246652cb2aff50f/Free_practice_test_-_General_Training_Reading_-_Flow_chart_compeltion_-_Sample_Task.pdf", 1, 2,
    null, 3,
    keys(33, [
      ["transmitted", "transmitted electronically"],
      phrases(["", "photographic"], ["film", "negative", "negatives"]),
      ["printing plates", "aluminium printing plates"], "programmed",
      ["damaged paper", "wrapping"], "weighed", ["paster robot", "paster robots"], "storage area"
    ]));

  add("g07", "reading", "general", "句子填空", "蜜蜂行为研究", "th-gr",
    "https://assets.ctfassets.net/unrdeg6se4ke/1VyZxXpLeuP8v1Uay7qhcv/68d902b196463507acdc0eb99acd8f95/Free_practice_test_-_General_Training_Reading_-_Sentence_Completion_-_Sample_Task.pdf", 1, 2,
    null, 3,
    keys(38, ["feeding dish", ["food", "food source"], "sun"]));

  add("g08", "reading", "general", "笔记填空", "媒体实习计划", "general-training-test",
    generalReading, 20, 21,
    null, 22,
    keys(1, ["experience", "diversity", "relocation", ["enrolment", "enrollment"], "transcript", "distance"]));

  add("g09", "reading", "general", "摘要填空", "西非历史", "general-training-test",
    generalReading, 28, 29,
    null, 30,
    keys(1, ["forest", "gold", "pottery", "sculptures", "vegetables"]));

  add("g10", "reading", "general", "信息判断", "铁路季票", "general-training-test",
    generalReading, 31, 32,
    null, 33,
    keys(1, ["TRUE", "TRUE", "TRUE", "TRUE", "NOT GIVEN", "FALSE"]));

  // Subjective tasks link to examiner comments or transcripts, not automatic band scores.
  add("aw01", "writing", "academic", "任务一 图表描述", "英国继续教育", "th-aw",
    "https://assets.ctfassets.net/unrdeg6se4ke/5Xs1eWPHUpH4RX9dBCVexC/7c1ee9ce9be734be5604ac4f4cbb39cf/academic-writing-sampletask1.pdf", 1, 1,
    academicWriting, 9,
    []);

  add("aw02", "writing", "academic", "任务一 图表描述", "广播与电视受众", "academic-test",
    academicWriting, 4, 4,
    academicWriting, 11,
    []);

  add("aw03", "writing", "academic", "任务一 流程图", "砖块生产", "academic-test",
    academicWriting, 5, 5,
    academicWriting, 13,
    []);

  add("aw04", "writing", "academic", "任务二 议论文", "家庭经济条件与成长", "academic-test",
    academicWriting, 6, 6,
    academicWriting, 18,
    []);

  add("aw05", "writing", "academic", "任务二 议论文", "国际旅游的影响", "academic-test",
    academicWriting, 7, 7,
    academicWriting, 23,
    []);

  add("gw01", "writing", "general", "任务一 书信", "更换学生宿舍", "idp-gt",
    "https://assets.ctfassets.net/unrdeg6se4ke/58jB31LHL8Bz53ygGMfdKS/efec2fc6f9ad6ee7968cc22ba6b3d73e/gtwritingsampletask1.pdf", 1, 1,
    generalWriting, 8,
    []);

  add("gw02", "writing", "general", "任务一 书信", "改善公共图书馆", "general-training-test",
    generalWriting, 4, 4,
    generalWriting, 10,
    []);

  add("gw03", "writing", "general", "任务二 议论文", "养老费用", "idp-gt",
    "https://assets.ctfassets.net/unrdeg6se4ke/3dcJjrbA2o2Z5j7ZH1X12Q/fde9dc3d05236a8f04ee686dfc1e83aa/gtwritingsampletask2.pdf", 1, 1,
    generalWriting, 16,
    []);

  add("gw04", "writing", "general", "任务二 议论文", "购物与休闲", "general-training-test",
    generalWriting, 6, 6,
    generalWriting, 20,
    []);

  add("s01", "speaking", "shared", "Part 1 日常访谈", "家乡与日常生活", "th-s",
    "https://assets.ctfassets.net/unrdeg6se4ke/7sAquhCZzb9NdzJkGzBhWi/1fac35784d0f05909ba21b5f6851a5e0/speakingsamplepart1prompt.pdf", 1, 1,
    "https://assets.ctfassets.net/unrdeg6se4ke/53NZUT5DaUikwzCLqzvVAD/38f3a206218f17c79dabeda3d068a5cf/speakingsamplepart1transcript.pdf", 1,
    [],
    "https://ielts.org/cdn/Sample-tests/Speaking/ielts-speaking-part-1-sample-recording.mp3");

  add("s02", "speaking", "shared", "Part 2 个人陈述", "一件重要的物品", "th-s",
    "https://assets.ctfassets.net/unrdeg6se4ke/42y8a5vNB0wlGMUADeAsXM/28cc02aee48b0fdfa8b334428936ccb2/speakingsamplepart2prompt.pdf", 1, 1,
    "https://assets.ctfassets.net/unrdeg6se4ke/4ZXt7ZjQ5Kf9b1ps4dsRm5/e080839356e4862084c4e56bcb998dbe/speakingsamplepart2transcript.pdf", 1,
    [],
    "https://ielts.org/cdn/Sample-tests/Speaking/ielts-speaking-part-2-sample-recording.mp3");

  add("s03", "speaking", "shared", "Part 3 深入讨论", "社会地位与价值观", "th-s",
    "https://assets.ctfassets.net/unrdeg6se4ke/3pXUWIDG4tGYJQHk1x2TC8/83e328e3c0d17ccd172c073db13c6cae/speakingsamplepart3prompt.pdf", 1, 1,
    "https://assets.ctfassets.net/unrdeg6se4ke/nNiC8aIerxvdn3muS3qHi/0053be1234254492deb3438a9afdb099/speakingsamplepart3transcript.pdf", 1,
    [],
    "https://ielts.org/cdn/Sample-tests/Speaking/ielts-speaking-part-3-sample-recording.mp3");

  if (typeof window !== "undefined") window.IELTSPracticeSets = sets;
  if (typeof module !== "undefined" && module.exports) module.exports = sets;
})();
