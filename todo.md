# todo

## 使用说明

- 本文件仅供临时性的进度追踪，其它文件不得引用
- todo 部分按照 [] 格式书写，并根据实现进度更新；背景等其他部分可以自由格式
- 新增时，在下方增加一个二级标题

## e2e 优化清单（来源：playwright-cli skill 审查，2026-11-28）

### 已做

- [x] refresh 等按钮恢复 enabled（11-recent-changes 内）；提取共享、覆盖其余文件 → 见 P1
- [x] e2e 失败隔离 / debug 日志基建 / clock 用法沉淀 → 已进 11 号与文档

### 待做

- [x] P1 refresh helper 提取到 e2e-helper.ts，02 / 06 / 10 / 11 统一等 enabled（扫描守卫竞态）
- [x] P2 slot teardown 检查 testInfo.status，失败时 dispose，下个用例拿干净实例
- [x] P6 删 07:32 冗余 `timeout: 5000`（等于默认值）
- [x] P8 e2e-readme 约定节补调试工作流：`pnpm e2e --debug=cli` + `playwright-cli attach`
- [ ] P3 计数断言改精确——评估后缓期：假绿需计数膨胀 10 倍，当前 fixture 无此路径；锚定正则侵入 15+ 处断言，等计数场景复杂化再做
- [ ] P4 大用例 test.step 分段（02 五场景、03 排序 150 行），失败 trace 可定位到段（随下次改动顺带）
- [x] P5 不动 fixture（为 3 个特例参数化共用基础设施不划算）：readme 已文档化双轨分工与手动清理规则；`NOTEPAD_PATH` 已提取共享
- [x] P7 02 吸顶验证改 `mouse.wheel`，替代 programmatic scrollTop（可选）
- [x] P9 config 加 `screenshot: "only-on-failure"`（可选，trace 已覆盖）
- [x] 日期列统一加到正常列 + 列排序（名称 / 备注 / 收录日期三态循环），见 13-column-sort.spec.ts；原序改为收录顺序（db rowid）
- [ ] 恢复行是否也升级为全部应用行能力（拖拽 / 备注）——待用户实际使用后定
