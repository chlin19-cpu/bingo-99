# 九九乘法賓果(多人連線)

## 在自己電腦試玩
```
npm install
npm start
```
電腦與手機連同一個 Wi-Fi,手機瀏覽器開 `http://電腦的區網IP:3000`。

## 上線給所有人玩(需要一個固定網址)
把整個資料夾放到任何可跑 Node.js 的主機(Render、Railway、Fly.io 皆可,啟動指令 `npm start`,Port 讀環境變數 PORT)。
部署後會得到 `https://你的網址`。

## 讓玩家「下載」成 app
- 玩家用手機瀏覽器開網址 → 「加到主畫面」,就會像 app 一樣全螢幕開啟(PWA)。
- 想上架 App Store / Google Play:用 Capacitor 包一層,`server.url` 指到上面的網址即可。

## 玩法
開房 → 房主可看到「加入申請」並同意/拒絕 → 至少 2 人即可開始。骰子由伺服器擲出,所有人同步看到動畫。
