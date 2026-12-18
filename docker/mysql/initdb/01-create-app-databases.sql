-- MySQL 官方镜像首启时执行（数据目录为空时），为纯 `docker compose up` 路径兜底建库授权。
-- 幂等：库已存在时为 no-op；一键部署.cmd 的运行时 CREATE DATABASE IF NOT EXISTS 与之互补。
-- 注意：本脚本以 root 身份在 itop 用户创建之后执行，因此可对 itop 用户授权。

CREATE DATABASE IF NOT EXISTS `itop_dg`       DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `itop_dg_test`  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `itop_ops`      DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `itop_ops_test` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `itop`          DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

GRANT ALL PRIVILEGES ON `itop_dg`.*       TO 'itop'@'%';
GRANT ALL PRIVILEGES ON `itop_dg_test`.*  TO 'itop'@'%';
GRANT ALL PRIVILEGES ON `itop_ops`.*      TO 'itop'@'%';
GRANT ALL PRIVILEGES ON `itop_ops_test`.* TO 'itop'@'%';
GRANT ALL PRIVILEGES ON `itop`.*          TO 'itop'@'%';

FLUSH PRIVILEGES;
