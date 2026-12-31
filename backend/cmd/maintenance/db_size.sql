-- DB 全体の大きさ（name は空）と、テーブルごとの大きさ（索引なども含む）。大きい順。正確な値は Neon の画面を正とする（16 の 7章）
SELECT '' AS name, pg_database_size(current_database()) AS bytes
UNION ALL
SELECT relname, pg_total_relation_size(relid) FROM pg_catalog.pg_statio_user_tables
ORDER BY bytes DESC, name;
