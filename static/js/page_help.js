/* 帮助手册：完整使用说明（v10 新增） */
window.Pages = window.Pages || {};

Pages.help = {
  render(main) {
    main.innerHTML = `
      <h2 class="page-title">❓ 使用手册</h2>
      <div class="page-sub">从零到日更的完整指南 · 所有数据保存在本地 data/ 目录</div>

      <div class="card"><h3>🚀 第一次使用（5 分钟跑通）</h3>
        <ol style="line-height:2.2;padding-left:20px">
          <li><b>配置中心</b> → 添加 API 档案：填 API 地址 + Key + 模型名（支持 OpenAI 通用格式与 Claude 原生格式，自动识别）→ 点「测试」确认连通</li>
          <li><b>配置中心</b> → 角色分工：把档案设为「正文写作」（其余环节不配则自动沿用它）→ 保存全部配置</li>
          <li><b>书架</b> → 新建书籍：填书名、题材标签、简介、目标字数</li>
          <li><b>写作台</b> → 右侧选「生成全书大纲」→ 满意后「存入大纲库」</li>
          <li>模式切回「续写章节」→ 开始生成 → 「采用」→ <kbd>Ctrl+S</kbd> 保存 → 点「归档摘要」让系统记住剧情</li>
        </ol>
      </div>

      <div class="grid2">
        <div class="card"><h3>✍️ 写作台功能速查</h3>
          <table class="tbl">
            <tr><td>六大生成模式</td><td class="muted">续写章节 / 全书大纲 / 分卷细纲 / 润色 / 扩写缩写 / 改写；后四种支持只处理选中片段，结果可对比后采用</td></tr>
            <tr><td>归档摘要</td><td class="muted">每章写完必点——生成剧情档案，更新人物状态/伏笔/时间线/名词表，是防崩文的核心</td></tr>
            <tr><td>防崩文校验</td><td class="muted">AI 审读当前章：OOC、剧情矛盾、设定冲突、重复桥段</td></tr>
            <tr><td>预览上下文</td><td class="muted">查看生成时注入了哪些资料、各占多少字</td></tr>
            <tr><td>专注 / 阅读 / Aa</td><td class="muted">专注=无干扰写作；阅读=全屏读者视角通读；Aa=字号行距页宽自定义</td></tr>
            <tr><td>其他工具</td><td class="muted">✨AI起标题、👥人物速查、🎲起名助手、🔎查找替换、📐一键排版、🕘历史版本、🚫敏感词</td></tr>
          </table>
        </div>
        <div class="card"><h3>⌨️ 快捷键</h3>
          <table class="tbl">
            <tr><td><kbd>Ctrl</kbd>+<kbd>K</kbd></td><td class="muted">命令面板：跳页面 / 切书 / 搜索 / 新建</td></tr>
            <tr><td><kbd>Ctrl</kbd>+<kbd>S</kbd></td><td class="muted">保存当前章节（写作台内）</td></tr>
            <tr><td><kbd>Esc</kbd></td><td class="muted">关闭任何弹窗 / 退出阅读模式</td></tr>
            <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td class="muted">阅读模式翻章</td></tr>
          </table>
          <h3 style="margin-top:16px">🧠 让 AI 记住全书资料（两条路线）</h3>
          <p class="muted" style="line-height:1.9">
          <b>路线A · 本地 RAG（全自动）</b>：素材库上传资料 → 资料理解页「重建索引」→ 写作时自动检索注入。配置「向量检索」档案效果最好，不配自动降级关键词模式。<br>
          <b>路线B · NotebookLM（深度理解）</b>：① 导出资料包上传到 notebooklm.google.com → ② 发送精读指令 → ③ 把产出的《写作圣经》粘贴回来。也可以跳过 NotebookLM 直接手写圣经。两条路线可同时用。</p>
        </div>
      </div>

      <div class="grid2">
        <div class="card"><h3>🗂 素材库使用建议</h3>
          <p class="muted" style="line-height:1.9">
          · <b>人物库</b>：一个人物一条，标题=人物名，正文写性格、说话方式、行为禁忌——出场人物会被优先注入<br>
          · <b>大纲库</b>：总纲标题带「总纲」二字；细纲里写「第N章：…」可被自动定位到对应章<br>
          · <b>参考范文</b>：只学文风不抄情节，配合「仿写爆款模板」效果最佳<br>
          · 上传支持 TXT/MD，自动识别 UTF-8/GBK 编码；改完素材记得重建 RAG 索引</p>
        </div>
        <div class="card"><h3>🛡 数据安全</h3>
          <p class="muted" style="line-height:1.9">
          · 每章保存前旧版本自动备份（历史版本可回溯恢复）<br>
          · 删书进回收站（data/books/_回收站），不物理删除<br>
          · 配置中心「数据维护」：一键整书/全站 zip 备份、数据体检与修复<br>
          · 密钥只存本机 data/config/，导出备份可选不含 Key<br>
          · 编辑内容每 8 秒自动暂存草稿，意外关闭可恢复</p>
        </div>
      </div>

      <div class="card"><h3>💡 常见问题</h3>
        <table class="tbl">
          <tr><td style="width:280px">生成报"尚未配置任何可用模型"</td><td class="muted">配置中心添加档案后，必须在「角色分工」里把它设为「正文写作」并保存</td></tr>
          <tr><td>生成中断 / 超时</td><td class="muted">配置中心调大「请求超时」；配置备用档案可自动切换；批量任务失败的章可单独取消重排</td></tr>
          <tr><td>写着写着人设崩了</td><td class="muted">检查是否每章都点了「归档摘要」；资料理解页可手动修正人物状态与伏笔；开启批量任务的「自动摘要」</td></tr>
          <tr><td>上下文超模型窗口</td><td class="muted">配置中心「上下文注入预算」按模型窗口调小各板块额度</td></tr>
          <tr><td>token 花得太快</td><td class="muted">设每日/单书预算上限；摘要/校验环节换低价模型；统计页看成本分布</td></tr>
          <tr><td>想换电脑</td><td class="muted">「备份全站数据」zip → 新电脑解压到 data/ → 启动即恢复（或直接拷贝整个版本文件夹）</td></tr>
        </table>
      </div>`;
  },
};
