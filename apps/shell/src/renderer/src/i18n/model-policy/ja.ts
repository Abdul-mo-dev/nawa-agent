import { en } from './en'

export const ja = {
  'General agent reasoning control': '汎用エージェントの推論設定',
  'Endpoint default only': 'エンドポイントの既定値のみ',
  'OpenAI reasoning effort': 'OpenAI の推論強度',
  'llama.cpp effort and token budget': 'llama.cpp の推論強度とトークン予算',
  'Anthropic thinking budget': 'Anthropic の思考トークン予算',
  'Anthropic adaptive thinking': 'Anthropic の適応型思考',
  'Google thinking budget': 'Google の思考トークン予算',
  'Google thinking level': 'Google の思考レベル',
  'Enable only controls and levels supported by this exact model and endpoint. Endpoint default sends no reasoning override.':
    'このモデルとエンドポイントが対応する設定とレベルのみ有効にしてください。エンドポイントの既定値では推論設定を上書きしません。',
  'Supported reasoning levels': '対応する推論レベル',
  'Default reasoning level': '既定の推論レベル',
  'Endpoint default': 'エンドポイントの既定値',
  Off: 'オフ',
  Low: '低',
  Medium: '中',
  High: '高',

  'Run location': '実行場所',
  'Local server': 'ローカルサーバー',
  'Cloud API': 'クラウド API',
  'Context limit (tokens)': 'コンテキスト上限（トークン）',
  'Output limit (tokens)': '出力上限（トークン）',
  'API output parameter': 'API 出力パラメーター',
  Automatic: '自動',
  'Test image understanding': '画像理解をテスト',
  'Image understanding passed.': '画像理解テストに合格しました。',
  'Image understanding was not verified.': '画像理解を確認できませんでした。',
  'Image understanding has not been tested for this configuration.':
    'この設定では画像理解をまだテストしていません。',
  'Click Save to use this vision setting in new tasks.':
    '新しいタスクでこの画像設定を使用するには「保存」をクリックしてください。',
  No: 'いいえ',
  Yes: 'はい',
  'Advanced model settings': 'モデルの詳細設定',
  'Tool calling verified.': 'ツール呼び出しを確認しました。',
  Local: 'ローカル',
  Cloud: 'クラウド',
  'Search unavailable for this format': 'この形式では検索できません',
  'Analysis unavailable for this format': 'この形式では分析できません',
  'Save a copy as XLSX to search, inspect or analyze it.':
    '検索・検査・分析には XLSX のコピーを保存してください。',
  'Extracted text is available; native inspection and editing are unavailable for this format.':
    '抽出テキストを利用できます。この形式ではネイティブ検査・編集は利用できません。',
  'Native analysis supports XLSX, XLSM, CSV, TSV and JSON tables.':
    'ネイティブ分析は XLSX、XLSM、CSV、TSV、JSON の表をサポートします。',
  'Codex output limits are advisory; large tool responses are rejected before execution.':
    'Codex の出力上限は目安です。大きすぎるツール応答は実行前に拒否されます。',
  'Model readiness': 'モデルの動作確認',
  'General Agent: tool round trip passed.':
    '汎用エージェント: ツール呼び出しと結果の受け取りを確認しました。',
  'General Agent: tool round trip did not pass.':
    '汎用エージェント: ツール呼び出しと結果の受け取りを確認できませんでした。',
  'General Agent: the test could not complete.': '汎用エージェント: テストを完了できませんでした。',
  'General Agent needs an API model; this CLI connection is unavailable for Pi.':
    '汎用エージェントには API モデルが必要です。この CLI 接続は Pi で利用できません。',
  'General Agent: the saved test is out of date — retest.':
    '汎用エージェント: 設定が変わったか確認結果が古くなりました。再テストしてください。',
  'General Agent: not tested.': '汎用エージェント: 未テストです。',
  'The saved General Agent test could not be checked.':
    '保存された汎用エージェントのテスト結果を確認できませんでした。',
  'Checking the saved test…': '保存されたテスト結果を確認中…',
  'Check this model connection and reasoning settings.':
    'モデルの接続と推論設定を確認してください。',
  'The model did not return the requested valid tool call.':
    'モデルが要求された有効なツール呼び出しを返しませんでした。',
  'The model did not complete the tool-result round trip.':
    'モデルがツール結果を受け取った後の応答を完了しませんでした。',
  'The request failed. Check the connection, server logs and model configuration, then retry.':
    'リクエストに失敗しました。接続、サーバーログ、モデル設定を確認して再試行してください。',
  'The test timed out. This does not mean the model lacks tool support.':
    'テストがタイムアウトしました。ツールに非対応であることを意味するものではありません。',
  'The test was stopped.': 'テストを停止しました。',
  'Workspace: tool round trip passed.':
    'ワークスペース: ツール呼び出しと結果の受け取りを確認しました。',
  'Workspace: tool round trip did not pass.':
    'ワークスペース: ツール呼び出しと結果の受け取りを確認できませんでした。',
  'Workspace: configuration changed — retest.':
    'ワークスペース: 設定が変わりました。再テストしてください。',
  'Workspace: not tested.': 'ワークスペース: 未テストです。',
  'Last tested': '最終テスト日時',
  'The model responded during this test.': 'このテスト中にモデルから応答がありました。',
  'A model response was not confirmed.': 'モデルからの応答は確認できませんでした。',
  'The endpoint’s underlying model revision is unknown. Retest after changing its model or template.':
    '接続先の実際のモデルの版は不明です。モデルやテンプレートを変更したら再テストしてください。',
  'This test used the managed local server configuration recorded at the time.':
    'このテストは、確認時に記録された管理対象ローカルサーバーの設定で実施しました。',
  'Testing General Agent…': '汎用エージェントをテスト中…',
  'Testing Workspace…': 'ワークスペースをテスト中…',
  'Stop test': 'テストを停止',
  'Workspace: the last test passed; retest after endpoint changes.':
    'ワークスペース: 前回のテストは成功しました。接続先のパラメーターを変更したら再テストしてください。',
  'Workspace: the last test failed; retest after endpoint changes.':
    'ワークスペース: 前回のテストは失敗しました。接続先のパラメーターを変更したら再テストしてください。',
} satisfies Record<keyof typeof en, string>
