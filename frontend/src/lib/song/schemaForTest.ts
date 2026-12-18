// テスト専用：曲データが shared/song.schema.json に合うかを確かめる（V-01）。画面のコードからは使わない
import Ajv2020 from "ajv/dist/2020";
import songSchema from "../../../../shared/song.schema.json";

// prefixItems の中で part だけを絞る書き方（type を書かない properties）は正しいスキーマなので、
// Ajv の「type も書くべき」という注意（strictTypes）だけを切る
const ajv = new Ajv2020({ allErrors: true, strictTypes: false });

export const validateSong = ajv.compile(songSchema);
