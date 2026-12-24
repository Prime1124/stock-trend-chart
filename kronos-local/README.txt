Kronos-base v2  |  Windows 10 / 11 · x64 CPU 版

1. 升级时请先退出旧窗口，旧版仅支持手动推演。将 ZIP 完整解压到短路径（例如 D:\Kronos）。双击 Start-Kronos.cmd。不要双击 runtime 下的 python.exe。
2. 首次运行会下载约 682 MB，包括 Python 依赖 256 MB 和模型、分词器约 425 MB。请在系统盘预留 3 GB。无需管理员权限、Git 或另装 Python。
3. 出现“已就绪”后自动打开个股推演。若未自动打开，可访问
   http://127.0.0.1:17635/?view=stock&symbol=0.001696&kronos=1
4. 输入股票代码并按回车，默认自动回测。首次可能需要数分钟。点击“应用参数”后，再点“开始 AI 推演”。可暂停回测或关闭自动回测。手动推演优先，可能需要等当前小批次完成。保持窗口打开，结束后按 Ctrl+C。下次仍双击同一文件。
   回测只用已结束日 K，比较 60、120、240、400 根历史，5、10、20 天预测，1、3、5 条路径。数据较短时自动缩减范围。先用 30 个日期选参，再用 25 个日期验证。看涨和看跌命中率各按对应信号统计。复权行情使用当前口径，历史除权和分红可能影响结果。
   缓存保存在当前浏览器中，复权口径、行情或页面来源变化可能触发重算。回测使用固定种子，普通推演仍随机采样。
5. 也可在 https://prime1124.github.io/stock-trend-chart/ 的“个股推演”中点击“检查连接”。浏览器阻止本地网络访问时使用第 3 步的本机页面。助手仅监听本机，不支持手机直接调用。
6. 默认不复权，沿用网站的日线数据。模拟只使用已结束日 K，预估的时间特征未完整考虑停牌与节假日。随机生成的路径含不确定性，不应用作真实概率。模拟不受涨跌停限制。
7. 首次安装从 PyPI、Hugging Face 下载，连接失败时尝试清华 PyPI 镜像和 hf-mirror.com。每个文件有 SHA-256 校验。运行推理无需上传输入到模型供应商。网页仍需联网查询公开行情。
8. 缓存目录 %LOCALAPPDATA%\PrimeKronos。中断可重新双击继续。缺少 DLL 时请安装微软官方 VC++ x64 运行库
   https://aka.ms/vs/17/release/vc_redist.x64.exe
   本启动包不含数字签名。请从本人确认的仓库下载，并核对发布的 SHA-256。
9. 手工下载权重时，分别将两个 model.safetensors 放入缓存目录下的 Kronos-base 和 Kronos-Tokenizer-base 文件夹。请勿改名或混用。依赖安装错误可退出所有助手，移走缓存内的 cpu- 开头目录再启动。卸载可删除解压目录和上述专用缓存。
10. 本地页面随压缩包发布。若网站有更新，可重新下载启动包，之前的模型缓存可复用。

代码来源 https://github.com/shiyu-coder/Kronos （MIT，见 model/LICENSE）
模型 https://huggingface.co/NeoQuasar/Kronos-base
分词器 https://huggingface.co/NeoQuasar/Kronos-Tokenizer-base
Python 3.12.10 Windows embedded x64，授权见 runtime/LICENSE.txt。
