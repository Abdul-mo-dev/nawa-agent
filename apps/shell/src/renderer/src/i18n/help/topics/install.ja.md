# Nawa のインストール

<!-- Modified for Nawa: installation and distribution guidance. -->

[Nawa のリリースページ](https://github.com/Abdul-mo-dev/nawa-agent/releases) からパッケージを入手するか、このリポジトリーからビルドしてください。上流の Nawa リリースは別の製品です。提供されるパッケージは配布者によって異なります。

## パッケージを選ぶ

| プラットフォーム | Nawa のパッケージ                                                       |
| ---------------- | ----------------------------------------------------------------------- |
| Windows x64      | `Nawa-Setup-<version>.exe`                                              |
| Windows ARM64    | 提供されている場合は `Nawa-Setup-<version>-arm64.exe`                   |
| macOS            | マシンの CPU アーキテクチャーに合う `.dmg`                              |
| Linux x64        | `nawa_<version>_amd64.deb`、`nawa-<version>.x86_64.rpm` または AppImage |

## Windows

Nawa のインストーラーを実行します。Windows の配布版には、署名された PC ごとのオフライン承認が必要です。デバイス要求をエクスポートし、そのビルドを配布する管理者から承認を受け取り、返されたライセンスをインポートしてください。更新では、その PC の有効な承認を再利用します。

[オフライン承認の手順](https://github.com/Abdul-mo-dev/nawa-agent/blob/main/docs/approved-pcs.md) を参照してください。インストール後、モデルとランタイムのセットアップを利用できます。これらの任意のコンポーネントは別途ダウンロードされます。

## macOS と Linux

macOS ではディスクイメージを開き、Nawa を Applications にコピーします。Linux ではディストリビューションのパッケージマネージャーで Nawa の deb または rpm をインストールするか、AppImage を実行します。選んだビルドに添付された署名とランタイムの案内に従ってください。

## ソースからビルドする

ソースビルドには Node.js 22.12 以降、npm 10 以降、Rust と各プラットフォームのネイティブビルドツールが必要です。Windows では Rust の MSVC ツールチェーン、Microsoft C++ Build Tools、Windows SDK を使用します。[Nawa の開発ガイド](https://github.com/Abdul-mo-dev/nawa-agent#development) を参照してください。

```sh
npm ci
npm run build:all
```

Windows では `Build-NawaInstaller.ps1` でインストーラーを作成します。macOS と Linux のネイティブパッケージは、それぞれ対応するビルド環境で `npm run dist:mac` と `npm run dist:linux` を実行して作成します。

## バージョンとコマンドライン

**設定 → 情報** にインストール済みのバージョンと更新チャンネルが表示されます。更新の有無は、配布者が設定したフィードによって決まります。

同梱の `nawa` CLI は Nawa の文書エンジンを使用します。外部アシスタントとの連携やコマンド例については、**コマンドラインとエージェント** を参照してください。
