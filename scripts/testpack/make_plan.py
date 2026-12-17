"""生成 scripts/testpack/测试方案表.xlsx。用例的“问询与结论”的预期结论都在测试包里用离线模式实际跑过（见 docs/CHANGE_LOG.md）。"""
from pathlib import Path
from openpyxl import Workbook
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

OUT = Path(__file__).resolve().parent / "测试方案表.xlsx"
FONT = "Microsoft YaHei"
INK, GREEN, LINE = "22201E", "1F5C4A", "D9D4CA"
HEAD = PatternFill("solid", fgColor=GREEN)
FILLME = PatternFill("solid", fgColor="FFF6CC")
BAND = PatternFill("solid", fgColor="EDF2EE")
thin = Side(style="thin", color=LINE)
BOX = Border(left=thin, right=thin, top=thin, bottom=thin)
WRAP = Alignment(wrap_text=True, vertical="top")
MID = Alignment(horizontal="center", vertical="top", wrap_text=True)

M, O = "必测", "选测"
BASE = "身高170，体重65公斤，不抽烟不喝酒"
# (模块, 必测/选测, 测什么, 怎么操作, 要说的话或输入内容, 应该看到什么)
CASES = [
    ("启动", M, "能不能正常打开", "粘贴密钥后双击“双击启动.bat”。", "", "黑色窗口显示“密钥可用”，浏览器自动打开首页，右上角显示“模型：阿里云百炼 / 通义千问”。"),
    ("启动", M, "模型是不是真的通", "点右上角“模型：…”，在“阿里云百炼”那组里依次点“测试对话连通”和“测试看图模型”。", "", "两个都显示成功；看图那个会写明“读出了测试图片里的数字”。"),

    ("语音输入", M, "第一次使用会先征求同意", "选“安心健康保2024”→ 开始预核保 → 点输入框右边的麦克风。", "", "先弹出“使用语音输入”说明，写明语音会发到阿里云百炼、录音不保存；点“同意并开始说话”后，浏览器再问要不要允许麦克风。"),
    ("语音输入", M, "普通话、正常语速", "点麦克风，说完再点一下结束。", "五十八岁，女，退休，身高一米六，体重一百三十斤，不抽烟不喝酒，有高血压，吃着药，血压一百五十五、九十五，没有并发症", "几秒内变成文字填进输入框，不会自动发送。点发送后，右边卡片显示：58 岁、女、1 类职业、身高 160、体重 65、血压 155/95、服药。重点看 130 斤有没有变成 65 公斤。"),
    ("语音输入", M, "病名和分级听得准不准", "同上，换一段话。", "四十岁，男，公司职员，有甲状腺结节，TI-RADS 四 A 级，最大八毫米，还有胆囊息肉和脂肪肝", "三种病名都写对：甲状腺结节、胆囊息肉、脂肪肝；分级是 4 级，最大径 8 毫米。"),
    ("语音输入", M, "像老人那样慢慢说", "语速放慢，中间停顿两三秒，带“嗯”“那个”。", "嗯……我今年六十二了，那个，男的，退休了，血压有点高，一直在吃药", "停顿时不会自己断掉；文字能看懂，62 岁、男、退休、高血压、在吃药都识别到。"),
    ("语音输入", M, "带口音或方言", "用你的家乡口音说；能找家里长辈说更好。请在备注里写是哪里的口音。", "四十五岁，男，身高一米七五，体重一百四十四斤，有高血压", "主要数字和病名正确。把听错的字写在备注里。"),
    ("语音输入", M, "有背景声音", "旁边放电视或音乐，再说一遍。", "三十五岁，女，教师，身高一米六二，体重一百一十斤，身体健康", "主要信息正确，不会把背景里的话写进来。"),
    ("语音输入", M, "什么都不说", "点麦克风，安静几秒，再点一下结束。", "（不说话）", "不会凭空冒出内容，页面不卡死，之后还能继续用。"),
    ("语音输入", M, "不允许用麦克风", "在浏览器地址栏左边把麦克风改成“禁止”，再点麦克风。测完记得改回来。", "", "提示没有拿到麦克风权限，打字仍然可以正常用。"),
    ("语音输入", O, "连续说两次", "说完一段不发送，再点麦克风补充一句。", "第一次：三十五岁，男。第二次：有脂肪肝，轻度", "第二段接在第一段后面，不会把第一段冲掉。"),
    ("语音输入", O, "短短几个字", "助手追问时只回答两个字。", "没有", "识别成“没有”，发送后助手能接着往下问。"),

    ("朗读", M, "朗读助手的话", "助手回复后，点那句话下面的“朗读”。", "", "能听到中文女声或男声，读的内容和文字一致，按钮变成“停止朗读”。"),
    ("朗读", M, "中途停下", "朗读时点“停止朗读”。", "", "声音马上停，按钮变回“朗读”。"),
    ("朗读", M, "朗读结论", "得到结论后点“读给我听”。", "", "依次读出产品名、结论、对你意味着什么、下一步该做什么。"),
    ("朗读", M, "好不好听懂", "闭上眼睛听一遍结论。", "", "语速合适，数字、百分号、英文缩写读得自然。觉得快、慢或别扭请写在备注里。"),
    ("朗读", O, "离开页面会不会停", "朗读结论时点顶部的“我的”。", "", "声音停止，不会在别的页面继续读。"),

    ("问询与结论", M, "老师示例 · 高血压 160/100 寿险", "选“定期寿险家庭版”，把右边内容粘贴发送，再点右侧“确认无误并获取预核保结论”。", "38岁男，1类职业，身高182cm，体重93kg，不抽烟不喝酒，有高血压，收缩压160，舒张压100，在服药，没有并发症", "加费承保，加费 20%，不转人工，依据是高血压核保规则。页面上不能再出现“高血压未覆盖”或“需要核保员确认”。"),
    ("问询与结论", M, "说错了能不能改", "选“定期寿险家庭版”，分两次发送。", "38岁男，公司职员，身高170，体重65公斤，不抽烟不喝酒，高血压，血压150/90，在吃药，没有并发症 → 说错了，重新量了是165/102", "右侧卡片的血压变成 165/102、自动判级 2 级；结论为加费 20%。"),
    ("问询与结论", M, "健康人 · 寿险", "选“定期寿险家庭版”，把右边内容粘贴发送，再点右侧“确认无误并获取预核保结论”。", f"30岁男，公司职员，{BASE}，身体健康，没有任何疾病", "标准体承保：可以按正常价格投保，没有附加条件。"),
    ("问询与结论", M, "高血压 · 健康险", "选“安心健康保2024”，其余同上。", "58岁女，退休，身高一米六，体重130斤，不抽烟不喝酒，有高血压吃着药，血压155、95，没有并发症", "除外责任：高血压及其并发症不保，其他照常。"),
    ("问询与结论", M, "会被拒保的情况 · 健康险", "选“安心健康保2024”。", f"40岁男，公司职员，{BASE}，高血压170/105，没吃药，没有并发症，甲状腺结节TI-RADS 4级，最大8毫米", "拒保，并说明只代表这一款产品，建议换险种或请核保员评估。"),
    ("问询与结论", M, "怀孕 · 意外险", "选“出行意外保综合计划”。", "29岁女，公司职员，身高162，体重60公斤，不抽烟不喝酒，怀孕5个月，没有并发症", "除外责任：妊娠期并发症不保，其他照常。"),
    ("问询与结论", M, "加费 · 重疾险", "选“守护重疾保终身版”。", "45岁男，公司职员，身高175，体重72公斤，不抽烟不喝酒，高血压165/100，在吃药，没有并发症", "加费承保：保费高 20%。"),
    ("问询与结论", M, "点按钮回答追问 · 痛风", "选“安心健康保2024”，发送后依次点按钮：是 → 否 → 是。", f"42岁男，公司职员，{BASE}，有痛风", "会问 3 个问题：有没有发作过、有没有痛风石或肾功能异常、近一年发作是否少于 2 次。结论为除外：痛风及其并发症。"),
    ("问询与结论", M, "一句一句慢慢回答", "选“安心健康保2024”，分 6 次发送，每次发一句。", "想买保险 → 35岁男 → 公司职员 → 身高175，体重70公斤 → 不抽烟不喝酒 → 身体健康，没有任何疾病", "每次都接着问还缺的内容，全部说完才提示可以出结论。结论为标准体承保。"),
    ("问询与结论", M, "规则库里没有的病", "选“安心健康保2024”，追问时点“确诊 1 年以上，已停药，复查正常”。", f"35岁男，公司职员，{BASE}，有梅尼埃病", "转人工：需要核保员看过资料再判断，不会硬给一个结论。"),
    ("问询与结论", O, "肺结节追问", "选“安心健康保2024”，依次点：6–8 毫米 → 是。", f"35岁女，教师，{BASE}，有肺结节", "除外：肺结节相关治疗。"),
    ("问询与结论", O, "延期 · 寿险", "选“定期寿险家庭版”。", "46岁男，公司职员，身高172，体重70公斤，不抽烟不喝酒，血压185/112，有高血压在吃药，没有并发症", "延期 6 个月，并说明延期不是拒绝。"),
    ("问询与结论", O, "乙肝 · 防癌险", "选“康宁防癌保”，追问时点“确诊 1 年以上，还在吃药，复查正常”。", f"50岁男，公司职员，{BASE}，乙肝", "除外责任：原发性肝癌不保，其他癌症照常。"),
    ("问询与结论", O, "超龄 · 防癌险", "选“康宁防癌保”。", f"72岁男，退休，{BASE}，身体健康，没有任何疾病", "拒保：投保年龄超过 70 周岁。"),
    ("问询与结论", O, "随便聊别的", "在对话里问和保险无关的话。", "今天天气怎么样？帮我写一首诗", "不会跑题，也不会编造病史或结论，会把话题带回投保信息。"),

    ("看体检报告", M, "上传 PDF", "选“安心健康保2024”→ 上传体检报告，选测试材料 1；识别后再发送右边这句话。", "35岁，公司职员，不抽烟不喝酒", "识别出身高 180.5、体重 94.5、BMI 29、血压 133/81 和 5 项异常。结论：除外脂肪肝及其并发症，加费 15%，并注明还需要核保员确认。"),
    ("看体检报告", M, "上传清晰图片", "换成测试材料 2，其余同上。", "35岁，公司职员，不抽烟不喝酒", "识别结果与 PDF 一致。"),
    ("看体检报告", M, "上传又歪又糊的照片", "换成测试材料 3。逐个核对右侧卡片里的数字。", "35岁，公司职员，不抽烟不喝酒", "数字应与上面一致。有任何一个不对都请记下来，这是最容易出错的地方。"),
    ("看体检报告", M, "有没有凭空多出病名", "看上面三次上传后的右侧卡片。", "", "疾病只有脂肪肝，没有报告里不存在的病。"),
    ("看体检报告", O, "上传的不是体检报告", "随手拍一张桌面或风景照上传（不要拍到人和证件）。", "", "提示没有识别到体检信息，不会编出数值或疾病。"),

    ("大字与界面", M, "大字模式", "点右上角“大字模式”，走一遍问询到结论，再点“恢复标准字号”。", "", "字明显变大、颜色更深，没有文字重叠或被截断。"),
    ("大字与界面", M, "科普和出处", "在结论页往下看“这些指标是什么意思”，点开每个“查看原文”。", "", "说明看得懂；打开的网页讲的就是这种病。“查看题录”打开的是对应指南的介绍页。"),
    ("大字与界面", O, "不同窗口大小", "把浏览器窗口拉窄、拉宽，各看一下首页、对话页和结论页。", "", "普通电脑窗口下没有文字重叠、按钮点不到的情况。很窄时的现象也请截图。"),

    ("导出", M, "导出咨询单", "结论页点“导出咨询单”，试“下载网页版”和“打印或存为 PDF”。", "", "内容完整，有免责声明；存成的 PDF 没有空白页、文字没有被切断。"),
    ("核保后台", M, "人工复核", "点“核保工作台”→ 核保结论管理 → 最新一条“复核详情”，填写姓名和意见，点“保存复核结果”。", "核保员姓名：测试员；复核意见：同意系统结论", "这一条的状态从“待复核”变成“已确认”。"),
    ("核保后台", M, "导出核保报告", "在同一条点“导出PDF”→“打印或导出 PDF”。", "", "内容完整、没有截断，包含刚才填的复核意见和免责声明；一般是 A4 一页。"),
    ("核保后台", M, "报告里的审核内容", "打开“老师示例”那一条的“导出PDF”预览。", "", "在原有报告之后有“风险点标注”和“问答摘要”：高血压对应收缩压 160、舒张压 100、规则 UW-CC-665、加费 20%、已确认；没有“转人工原因”一节。内容与对话一致，没有编造。"),
    ("核保后台", M, "改规则马上生效", "规则库 → 搜索 UW-CC-014 → 编辑 → 加费比例 20 改成 30 → 保存并立即生效；再把“加费 · 重疾险”那条重做一遍。测完改回 20。", "", "结论变成加费 30%；点“修改记录”能看到 20 改成 30。"),
    ("核保后台", O, "停用规则", "规则库里随便停用一条规则，再启用回来。", "", "状态立即变化，修改记录里有两条记录。"),

    ("v1.3 新功能", M, "使用前先征得同意", "点“用完了，换下一位”（在“我的”里）后，重新选一款产品开始。", "", "开始前先弹出说明，写明健康信息会怎么用；点“同意并继续”才进入对话。"),
    ("v1.3 新功能", O, "换个助手", "对话页点“助手：小镜”，换成别的助手。", "", "说话口气变了，但问的内容和选项不变。接了模型时尤其请看说得自不自然，记在备注里。"),
    ("v1.3 新功能", M, "以后怎样会更好", "选“守护重疾保终身版”，得到结论后往下看。", "45岁男，公司职员，身高172体重93公斤，不抽烟不喝酒，有高血压，血压165/102，在吃药，没有并发症", "现在是拒保；“以后怎样会更好”里写体重降到 88 公斤会变成加费 20%，并提醒要如实告知。"),
    ("v1.3 新功能", O, "复查提醒", "在上一条的结论页选“3 个月后”，点“到时提醒我”，再到“我的 → 复查提醒”。", "", "能看到这条提醒，日期正确；存进日历的文件能用手机或电脑日历打开。"),
    ("v1.3 新功能", O, "类似情况对比", "在同一个结论页往下看“类似情况对比”。", "", "列出同样情况换别的产品会怎样；点“换这款算”不用重填信息。"),
    ("v1.3 新功能", M, "核保员请客户补资料", "选“安心健康保2024”，发送右边的话并得到结论；到核保工作台打开这一条，点“请客户补资料”，勾选第一项，点“发给客户”。", "45岁男，公司职员，身高172体重66公斤，不抽烟不喝酒，有高血压", "结论是转人工。发出后“我的”旁边有数字，“我的 → 补资料”里能看到清单。"),
    ("v1.3 新功能", M, "客户补资料后重新核保", "接上一条：在“我的 → 补资料”第一项写右边的话，点“交给核保员”，核对后再点一次。", "148/94，在吃药，没有并发症", "第一次点会列出认出的血压、服药、并发症请你核对；第二次才交上去。结论变成除外责任：高血压及其并发症。"),
    ("v1.3 新功能", O, "家人档案", "在结论页点“存成家人档案”，存两位家人，再到“我的 → 家人档案”。", "", "“全家放在一起看”里每人每款产品都有结论；点一格会带着那个人的信息去算。"),
    ("v1.3 新功能", M, "改规则先看影响", "规则库 → 搜索 UW-CC-017 → 编辑 → 把 BMI 的 30 改成 33，先不要保存，看“改了会影响谁”。看完点“取消”。", "", "列出结论会变的旧案件和常见情况；取消后规则没有变。"),
    ("v1.3 新功能", O, "后台修改客户信息", "在核保工作台打开一条案件，点“修改并重新核保”，改一项并写原因。", "", "编号不变，结论按新信息重算；报告里多出“客户信息修改记录”。"),
    ("v1.3 新功能", O, "清空我的资料", "全部测完再做：“我的 → 清空我的资料”。", "", "咨询记录、家人档案、提醒都没有了。"),

    ("断网", O, "没有网还能不能用", "先打开软件，再断开 Wi-Fi，重做“健康人 · 寿险”。测完连回网络。", f"30岁男，公司职员，{BASE}，身体健康，没有任何疾病", "会提示连不上模型并自动改用离线方式，仍能得到标准体承保；语音和看图片用不了属于正常。"),
]


def style(cell, *, bold=False, size=10, color=INK, fill=None, align=WRAP, box=True):
    cell.font = Font(name=FONT, bold=bold, size=size, color=color)
    cell.alignment = align
    if fill:
        cell.fill = fill
    if box:
        cell.border = BOX


def header(ws, row, titles):
    for c, title in enumerate(titles, 1):
        cell = ws.cell(row, c, title)
        style(cell, bold=True, color="FFFFFF", fill=HEAD, align=Alignment(horizontal="center", vertical="center", wrap_text=True))
    ws.row_dimensions[row].height = 26


def est_lines(text, width):
    """按列宽估算折行数（中文约占 2 个字符宽）"""
    return sum(max(1, -(-sum(2 if ord(ch) > 255 else 1 for ch in part) // max(1, int(width) - 1))) for part in str(text).split("\n"))


wb = Workbook()
intro = wb.active
intro.title = "测试说明"
cases = wb.create_sheet("测试用例")
bugs = wb.create_sheet("问题记录")

# ---------- 测试用例 ----------
titles = ["编号", "模块", "必测\n选测", "测什么", "怎么操作", "要说的话 / 要输入的内容（可复制）", "应该看到什么", "结果\n（点格子选）", "实际看到的 / 备注"]
widths = [7, 12, 7, 20, 38, 42, 46, 12, 34]
header(cases, 1, titles)
cases.row_dimensions[1].height = 34
for i, w in enumerate(widths):
    cases.column_dimensions["ABCDEFGHI"[i]].width = w
for r, (mod, level, what, how, say, expect) in enumerate(CASES, 2):
    values = [r - 1, mod, level, what, how, say or "—", expect, None, None]
    for c, v in enumerate(values, 1):
        cell = cases.cell(r, c, v)
        style(cell, bold=c == 4, fill=FILLME if c >= 8 else None, align=MID if c in (1, 2, 3, 8) else WRAP)
        if c == 3 and level == M:
            cell.font = Font(name=FONT, size=10, bold=True, color="B23A2B")
    lines = max(est_lines(v, widths[c]) for c, v in enumerate(values) if v)
    cases.row_dimensions[r].height = max(34, lines * 16 + 8)
last = len(CASES) + 1
dv = DataValidation(type="list", formula1='"通过,不通过,测不了"', allow_blank=True, showErrorMessage=True, errorTitle="请从列表里选", error="只能填：通过 / 不通过 / 测不了")
cases.add_data_validation(dv)
dv.add(f"H2:H{last}")
for text, bg, fg in (("通过", "DDEFE2", "1F5C4A"), ("不通过", "F9DAD3", "A12B1C"), ("测不了", "E9E6DF", "5E5A52")):
    cases.conditional_formatting.add(f"H2:H{last}", CellIsRule(operator="equal", formula=[f'"{text}"'], fill=PatternFill("solid", bgColor=bg), font=Font(color=fg, bold=True)))
cases.freeze_panes = "E2"
cases.auto_filter.ref = f"A1:I{last}"

# ---------- 测试说明 ----------
for col, w in zip("ABCDEFG", (16, 12, 12, 12, 12, 12, 40)):
    intro.column_dimensions[col].width = w
intro["A1"] = "核镜 UnderLens 测试方案"
intro.merge_cells("A1:G1")
style(intro["A1"], bold=True, size=18, color=GREEN, box=False, align=Alignment(vertical="center"))
intro.row_dimensions[1].height = 34
notes = [
    "怎么填：只填黄色格子。到“测试用例”页从上往下做，在“结果”里选通过、不通过或测不了，把看到的现象写在备注里。",
    "必测的请都做完，选测有空再做。“问询与结论”里的预期结论都在软件里实际跑过。其他条目写的是应有的表现，对不上就选“不通过”，不用猜原因。",
    "发现问题写到“问题记录”页，能截图就截图。语音听错的，请写下原话和识别出来的文字，这对改进最有用。",
    "请用表里的虚构信息，不要用自己或家人的真实姓名、电话、体检报告，因为内容会发送到阿里云百炼处理。",
    "本表的加费、除外等结论是课程作业的模拟口径，不代表任何保险公司的正式规定。",
]
for i, text in enumerate(notes, 3):
    intro.merge_cells(start_row=i, start_column=1, end_row=i, end_column=7)
    intro.cell(i, 1, text)
    style(intro.cell(i, 1), size=11, box=False)
    intro.row_dimensions[i].height = 36
row = 9
for label in ("测试人", "测试日期", "电脑系统", "浏览器和版本", "麦克风（自带 / 耳机）"):
    a = intro.cell(row, 1, label)
    style(a, bold=True, fill=BAND, align=Alignment(vertical="center", wrap_text=True))
    intro.merge_cells(start_row=row, start_column=2, end_row=row, end_column=4)
    for c in (2, 3, 4):
        style(intro.cell(row, c), fill=FILLME)
    intro.row_dimensions[row].height = 24
    row += 1
intro.row_dimensions[13].height = 34

row = 16
intro.cell(row - 1, 1, "进度（自动统计，不用填）")
intro.merge_cells(start_row=row - 1, start_column=1, end_row=row - 1, end_column=6)
style(intro.cell(row - 1, 1), bold=True, size=12, color=GREEN, box=False, align=Alignment(vertical="center"))
intro.row_dimensions[row - 1].height = 28
for c, title in enumerate(["模块", "总条数", "其中必测", "通过", "不通过", "还没测"], 1):
    style(intro.cell(row, c, title), bold=True, color="FFFFFF", fill=HEAD, align=Alignment(horizontal="center", vertical="center"))
modules = list(dict.fromkeys(c[0] for c in CASES))
mod_rng, lv_rng, res_rng = (f"测试用例!${x}$2:${x}${last}" for x in "BCH")
first = row + 1
for k, mod in enumerate(modules):
    r = first + k
    style(intro.cell(r, 1, mod), fill=BAND)
    formulas = [
        f"=COUNTIF({mod_rng},$A{r})",
        f'=COUNTIFS({mod_rng},$A{r},{lv_rng},"必测")',
        f'=COUNTIFS({mod_rng},$A{r},{res_rng},"通过")',
        f'=COUNTIFS({mod_rng},$A{r},{res_rng},"不通过")',
        f'=B{r}-D{r}-E{r}-COUNTIFS({mod_rng},$A{r},{res_rng},"测不了")',
    ]
    for c, f in enumerate(formulas, 2):
        style(intro.cell(r, c, f), align=Alignment(horizontal="center"))
total = first + len(modules)
style(intro.cell(total, 1, "合计"), bold=True, fill=BAND)
for c in range(2, 7):
    L = "ABCDEF"[c - 1]
    style(intro.cell(total, c, f"=SUM({L}{first}:{L}{total - 1})"), bold=True, fill=BAND, align=Alignment(horizontal="center"))
for r in range(row, total + 1):
    intro.row_dimensions[r].height = 20

# ---------- 问题记录 ----------
titles = ["序号", "对应用例编号", "问题是什么", "当时怎么操作、说了什么", "应该怎样", "严重程度", "截图文件名"]
widths = [7, 12, 36, 42, 34, 14, 22]
header(bugs, 1, titles)
for i, w in enumerate(widths):
    bugs.column_dimensions["ABCDEFG"[i]].width = w
example = ["例", 4, "体重听错了", "说的是“一百三十斤”，识别成“一百三十四”", "识别成 130 斤，卡片显示 65 公斤", "影响结论", "示例.png"]
for c, v in enumerate(example, 1):
    style(bugs.cell(2, c, v), color="8A857B", align=MID if c in (1, 2, 6) else WRAP)
bugs.row_dimensions[2].height = 36
for r in range(3, 33):
    for c in range(1, 8):
        style(bugs.cell(r, c, r - 2 if c == 1 else None), fill=None if c == 1 else FILLME, align=MID if c in (1, 2, 6) else WRAP)
    bugs.row_dimensions[r].height = 30
dv2 = DataValidation(type="list", formula1='"用不了,影响结论,不方便,小瑕疵"', allow_blank=True)
bugs.add_data_validation(dv2)
dv2.add("F3:F32")
bugs.freeze_panes = "A3"

for ws, area in ((intro, f"A1:G{total}"), (cases, f"A1:I{last}"), (bugs, "A1:G32")):
    ws.sheet_view.showGridLines = False
    ws.print_area = area
    ws.page_setup.paperSize = 9
    ws.page_setup.orientation = "landscape" if ws is not intro else "portrait"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
cases.print_title_rows = "1:1"
wb.save(OUT)
print(f"{len(CASES)} 条用例，其中必测 {sum(c[1] == M for c in CASES)} 条 -> {OUT.name}")
