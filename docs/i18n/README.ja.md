# Nawa

<!-- Modified for Nawa: replaces the inherited Japanese Nawa README. -->

Nawa は [上流プロジェクト](../../NOTICE) から派生したオフィスワークスペースです。文書、表計算、スライド、PDF、Markdown、HTML の編集に、フォルダー内の選択ファイルを対象とするチャットと、開いているファイル専用のアシスタントを組み合わせています。

[English](../../README.md) · [العربية](README.ar.md)

## 主な機能

- デスクトップの「汎用エージェント」では、ファイルを選択せずに Pi に依頼できます。コードの編集やコマンド、スクリプトの実行は、内容を確認してから一回ずつ許可できます。[利用ガイド（英語）](../general-agent.md)
- フォルダーを開き、選択したファイルについて質問できます。
- 開いている文書を、そのエディターのツールで読み取り、編集できます。
- フォルダーチャットが提案したファイル変更を、保存前に確認できます。
- 選択したファイルを検索や表データ分析に利用できます。
- ローカルの llama.cpp モデルや外部 API を設定し、チャットごとにモデルを選べます。
- 同梱の `nawa` CLI と、外部アシスタント向けの任意の MCP 連携を利用できます。

## インストールと開発

[Nawa のリリース](https://github.com/Abdul-mo-dev/nawa-agent/releases) を利用するか、このリポジトリーからビルドしてください。Nawa のリリースは別の製品です。

Windows の配布版には [PC ごとのオフライン承認](../approved-pcs.md) が必要です。モデルと依存ソフトウェアの設定については [ランタイム設定](../runtime-setup.md) を参照してください。

Windows のソースビルドには Node.js 22.19 以降、npm 10 以降、Rust の MSVC ツールチェーン、Microsoft C++ Build Tools、Windows SDK が必要です。

```powershell
npm ci
.\Start-NawaShell.ps1
```

インストーラーは `.\Build-NawaInstaller.ps1` で作成します。詳細は [開発ガイド](../../CONTRIBUTING.md)、[ブラウザー版](../../BROWSER-README.md)、[文書一覧](../README.md) を参照してください。

## ライセンスと連絡先

[Apache License 2.0](../../LICENSE) と [上流の著作権・帰属表示](../../NOTICE) を保持しています。Copyright 2026 Mainfunc, Inc. を含む既存の表示と、各依存コンポーネントのライセンスが適用されます。

不具合や機能提案は [Nawa Issues](https://github.com/Abdul-mo-dev/nawa-agent/issues) へ、脆弱性の報告は [セキュリティーポリシー](../../SECURITY.md) に従ってください。
