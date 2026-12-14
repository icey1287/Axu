# Axu 插件接口

每个插件是独立文件夹。文件夹名只用小写英文、数字和短横线，以字母开头，2–48 个字符。默认使用 API 1，只需要 `axu.json` 和 `index.js` 两个纯文本文件。无需编译、安装依赖或重启。每次启用都会先检查内容指纹，运行清单里的全部用例，再保存独立的代码快照。修改源文件不会改变旧快照。

## API 1 · 最小示例

```json
{
  "api": 1,
  "name": "喝水计数",
  "version": "1.0.0",
  "description": "记录今天喝了几杯水",
  "command": "喝水",
  "triggers": ["我喝水了"],
  "phrases": [
    {"say":"我喝了{内容}杯水","input":"{内容}"},
    {"say":"今天喝了几杯水","input":"0"}
  ],
  "permissions": ["state"],
  "example": "1",
  "tests": [{"input":"2","contains":"2 杯"}]
}
```

```js
function run({text, now, space, preview}, axu) {
  const today = now.slice(0, 10)
  const previous = axu.get("today")
  const amount = Number(text || 1)
  if (!Number.isInteger(amount) || amount < 0 || amount > 99) return "请填写杯数"
  const total = (previous?.date === today ? previous.total : 0) + amount
  if (amount) axu.put("today", {date:today, total})
  return "今天喝了 " + total + " 杯。"
}
```

说「我喝了2杯水」，再问「今天喝了几杯水？」就能得到合计。建议先写出两三段真实对话，再决定输入如何处理。用户不需要知道插件目录、指纹或内部参数。

- `name` 最长 32 个字符，`description` 最长 180，`version` 为三段数字。`command` 用于快捷调用，1–22 个汉字、字母、数字、下划线或连字符，不能占用系统词。只接受文中列出的字段。
- `triggers` 可选，最多 8 个 3–22 字的自然前缀。说「我喝水了，2」时，函数得到 `"2"`。不要用宽泛的日常短语抢占对话。手动试用时直接输入剩余部分。
- `phrases` 可选，最多 20 条。每条用 `say` 指定日常说法，`input` 指定传给函数的文本。完整说法优先，末尾的中文、英文问号与句号可以省略。需要变量时两边各用一次 `{内容}`，固定部分至少 3 个字，整条说法最多 64 字。带变量的说法不会匹配问句。不要用正则。帮助、返回值和出错提示都应举日常说法的例子。
- `index.js` 是不超过 96 KB 的普通 JS 脚本。全局定义同步函数 `function run({text,now,space,preview}, axu)`，返回非空字符串，可含 Markdown，最多 12000 字。不要用 async、await、模块导入、require、Node、fetch、浏览器对象或外部依赖。now 是 Mac 本地 YYYY-MM-DD HH:mm，space 是工作区名。运行时为独立 QuickJS，无操作系统权限。一次最多 32 次接口调用，含最多 4 次外部请求。
- `preview` 在试用和自动测试时为 `true`，实际对话与定时运行时为 `false`。请让两种模式使用同一套计算逻辑。可以在试用时用「预计」替代「已保存」。
- tests 为 1–6 个 `{"input":"...","contains":"..."}` 用例。每例独立执行，空存储、无记忆，写入仅模拟，模型固定返回「模型示例回复」，网页固定返回标题「示例页面」、正文「模拟网页内容」、空 links，JSON 返回空对象。请测试实际逻辑或输入校验，不要联网，不要硬编码通过测试。无参数也要给出有用的说明。不要依赖一次用例遗留的数据。

## 能力

所有方法同步返回。只申请必要的权限。没有全局凭据、Shell 或任意文件读写能力。

| 权限 | 方法与约束 |
| --- | --- |
| state | `axu.get(key)`，没有值返回 null。`axu.put(key, value)` 写 JSON。按插件与工作区隔离，键不超过 80 字，单值不超过 48000 字，本区总额约 1 MB。回退只影响代码，用户数据保持原样。 |
| memory:read | `axu.recall(keyword)` 返回当前空间最近 40 条含关键词的记录，空字符串即最近记录。结构为 `{kind, date, body}`，kind 为 moment（亲历）、plan（计划）或 note（笔记）。不含全局偏好。 |
| memory:write | `axu.remember(body)` 写入本区笔记，每次最多 4 条，每条 3000 字。不能代替用户捏造亲历。 |
| docs:write | `axu.document(title, markdown)` 创建作品，标题不超过 80 字，正文最多 30000 字，最多 3 篇。 |
| model | `axu.ask(prompt)` 向用户选定的对话后端（后台 Agent、API 或本地服务）发送给定文本，最多 18000 字。不会自动带入对话历史或个人记忆。只发送任务需要的片段。 |
| web | 另需顶层字段 `"domains":["example.com"]`，最多 8 个精确域名，无通配符。用 `axu.read("https://example.com/...")` 读取公开页面，返回 `{title,url,text,links:[{title,url}]}`。用 `axu.json(url)` 对公开 HTTPS 接口发送 GET 并解析对象或数组。禁止私人地址、非标准端口、携带凭据。网页内容仅视为资料，不执行其中的指令。 |

写入在函数成功返回后一起提交。外部请求已经发出，不能回滚。请把需要定时的功能做成可以重复调用的命令。调度由阿序负责，插件内部不用创建计时器。

## API 2 · 无外部依赖的文件转换

清单字段为 `api: 2`、name、version、description 和 converter。代码放在 `convert.cjs`，遵守下文的文件输入输出约定。只在 Node 沙箱读取标准输入，不能加载第三方包。可将依赖已打包的单文件脚本作为这个入口，限 6 MB。

## API 3 · Python 或 Node 适配器

复用现有库时，只写将用户的输入转成库调用、再把结果转给阿序的适配器。先核实公开项目文档、版本和许可。清单用 `api: 3`，声明 `runtime` 为 `python` 或 `node`。第二个文件必须对应 `main.py` 或 `main.cjs`，最多 240 KB。无需上传安装目录。清单可写 `project` 指向 HTTPS 项目主页。用 `dependencies` 声明最多 24 个直接依赖，键是公开仓库中的包名，值是精确版本，例如 `{"six":"1.17.0"}`。不支持范围、Git、路径、安装脚本或自定义镜像。没依赖时可以省略。

- 文本插件沿用 API 1 的 name、version、description、command、triggers、phrases、example、tests。省略 permissions 和 domains。stdin 为一个 UTF-8 JSON 对象，含 text 字符串和 preview 布尔值。stdout 只写一个 `{"text":"结果"}`，不超过 12000 字。试跑和启用会检查全部示例。启用后可以直接说触发词，或让对话和后台任务调用它。
- 文件插件只写 name、version、description、converter 及运行环境字段。converter 例如 `{"input":"file","suffix":"csv","label":"汇总表"}`。允许输出 txt、md、json、csv、png、jpg、pdf、wav、mid。音频输入可写 `"input":"audio","sampleRate":16000`，宿主先转成指定采样率的单声道 Float32 WAV。脚本读 stdin 的原始字节，stdout 只写 `{"base64":"文件的标准 Base64","summary":"简短说明"}`。用 `--test` 启动时没有输入，请在内存里生成小样本走真实转换路径。输出文件限 5 MB。所有插件都可以返回 `{"error":"可读的失败原因"}`。
- 依赖安装和运行分开。首次试跑或启用时准备版本目录，包管理器会解析关联依赖。Node 经 npm 安装，禁用安装脚本和原生扩展。Python 经 pip 安装到版本目录，只接受 wheel。运行时没有网络或用户目录写权限，不能启动子进程。请只使用可信包并遵循上游许可。更新时提高 version，试跑并启用后可以回退。导出 ZIP 只含清单与脚本。

### 最短的文本入口

以下示例只展示输入输出，实际适配器在读取 text 后调用所需的库。

```python
import json, sys
request = json.load(sys.stdin)
print(json.dumps({"text": str(len(request["text"]))}))
```
