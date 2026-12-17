# LiveLens Studio 实况镜头 · iPhone 安装说明

适用于 iOS 16.0 及以上的 iPhone。请在 **Windows 电脑** 上打开 [最新发布页](https://github.com/ghamarporrahimy-cell/livelens-studio/releases/latest)，从 Assets 下载 **[LiveLensStudio-iOS.ipa](https://github.com/ghamarporrahimy-cell/livelens-studio/releases/latest/download/LiveLensStudio-iOS.ipa)**。链接在首次成功发布后生效。若从 Actions 下载了 ZIP，先解压一层取出 IPA，保留 IPA 原样。

这是未签名的安装包。选下面一种方法签名即可。电脑已装好驱动、设备已配对时，操作大约需要 3 分钟。首次安装驱动、下载、验证账号和重启可能更久。免费 Apple 账户的签名通常 7 天到期，届时用原账号和同一个应用标识重新签名安装。请只在自己信任的电脑和签名工具中操作，勿把密码、验证码或证书发给别人。

## 方法一　Sideloadly

1. 从 [Sideloadly 官网](https://sideloadly.io/) 下载 Windows 版。按官网 Windows 要求安装 Apple 网页版 iTunes 和 iCloud。已有微软商店版本时先核对官网的兼容性提示。
2. 用数据线连接 iPhone，解锁手机，轻点「信任」并输入手机锁屏密码。打开 Sideloadly，确认设备栏显示你的 iPhone。
3. 拖入 `LiveLensStudio-iOS.ipa`，填写自己的 Apple 账户，按 **Start**。按软件提示完成本机验证。出现 Done 后在手机上找「实况镜头」。
4. 若提示未受信任，进入「设置 → 通用 → VPN 与设备管理」，选择自己的开发者账户并信任。若提示开发者模式，进入「设置 → 隐私与安全性 → 开发者模式」，开启后重启并再次确认。详见 [Apple 开发者模式说明](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device/)。

## 方法二　爱思助手免费 Apple ID 自签

1. 安装 [爱思助手 Windows 版](https://www.i4.cn/)，连接、解锁并信任电脑。
2. 打开「工具箱 → IPA 签名」，点「添加 IPA 文件」选择下载的 IPA。切换「使用 Apple ID 签名」，添加自己的 Apple ID，按提示绑定当前 iPhone 的设备标识。
3. 勾选应用和对应的账号，点「开始签名」。成功后打开已签名文件的位置，在爱思助手「应用游戏」中选择安装本地 IPA，务必选**刚生成的已签名文件**。按上面第 4 步完成信任和开发者模式。可对照 [爱思官方图文教程](https://www.i4.cn/news_detail_38195.html)。

已有 AltStore 或 SideStore 的用户也可通过工具的导入入口选择该 IPA 并按其流程签名。若出现应用标识已占用，请让签名工具生成唯一标识，续签时保持该标识不变。

## 打开后保存第一张实况

1. 点「导入照片」，选择一张原本可以长按播放的实况照片。首次选取后，允许读取该照片。iCloud 原件需要网络下载。若手头已有同名 JPG 和 MOV，可点「从文件导入」一起选中。
2. 确认出现 LIVE 徽标，选镜头和地点。点「导出照片」，检查面板中有 **JPG + MOV**，再点「一键保存到相册（真 LIVE 实况）」。按系统提示允许添加照片。普通照片只显示「保存到相册」。
3. 在系统「照片」的最近保存项目中找新照片。若按拍摄日期排序，原时间或自定义时间可能让它出现在较早的日期。应只有一个新项目，长按检查动态，上滑核对镜头和地图。原片不会被覆盖。
4. 多张时可先「应用到全部」，再点「一键批量保存到相册」。写入中途失败时，已成功的项目会保留。需要备份原始两件文件时，选「导出实况 ZIP → 存储到文件」。

没有 LIVE 按钮时先检查是否缺少配对 MOV，再检查「设置 → 隐私与安全性 → 照片 → 实况镜头」的访问权限。网页导出的 `.livp` 是未压缩的双文件包，需交给支持此格式的工具导入。HEIC 转 JPEG 采用 0.95 质量，会重新编码。JPEG 输入保留原有压缩图像。保存用时取决于文件大小、iCloud 下载和系统授权。

## 开发者用 TestFlight 分发

需要加入 Apple Developer Program、具备 App Store Connect 权限，并用支持当前上传要求的 Xcode 构建。云端未签名 IPA 用于个人自签。TestFlight 需要从源码重新归档并由团队签名。

1. 在 Apple Developer 和 App Store Connect 创建匹配的唯一 Bundle ID 和 App 记录。下载本项目源码，用 Mac 进入 `ios-app`，执行以下命令。

   ```sh
   brew install xcodegen
   python3 sync-web.py
   xcodegen generate
   open LiveLensStudio.xcodeproj
   ```

2. 在项目 Build Settings 把 `LIVELENS_BUNDLE_ID` 改为自己注册的值。在 Signing & Capabilities 选择 Team，开启自动签名。每次上传递增 Build 号。选择 LiveLensStudio scheme 和通用 iOS 真机目标，执行 Product → Archive。
3. 在 Organizer 选择 Distribute App → App Store Connect → Upload。完成处理后，在 App Store Connect 的 TestFlight 中填写测试信息和合规信息，添加内部测试员。面向外部用户时创建外部群组并按要求提交 Beta App Review，通过后再发送邀请或公开链接。测试者安装苹果 TestFlight，点邀请链接安装，无需个人自签。
4. 详见 [Apple 的归档与分发指南](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) 和 [TestFlight 测试说明](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)。
