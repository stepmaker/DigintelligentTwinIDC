#!/bin/bash

# iTop Docker Entrypoint
# 注意：未使用 set -e，因为 MySQL 未就绪时仍需启动 Apache 提供 /setup/ 页面
# 用于处理 iTop 容器启动时的配置

echo "=== iTop Container Starting ==="
echo "Time: $(date '+%Y-%m-%d %H:%M:%S')"
echo "PHP Version: $(php -v | head -1)"

# 等待 MySQL 就绪（使用 PHP 检测）
wait_for_mysql() {
    local host="${MYSQL_HOST:-${ITOP_DB_HOST:-itop-mysql}}"
    local port="${MYSQL_PORT:-${ITOP_DB_PORT:-3306}}"
    local user="${MYSQL_USER:-${ITOP_DB_USER:-itop}}"
    local password="${MYSQL_PASSWORD:-${ITOP_DB_PASSWORD:-itop_password}}"
    local db="${MYSQL_DATABASE:-${ITOP_DB_NAME:-itop}}"

    echo "Waiting for MySQL at $host:$port..."

    local max_attempts=30
    local attempt=0

    while [ $attempt -lt $max_attempts ]; do
        if php -r "
            try {
                \$pdo = new PDO('mysql:host=$host;port=$port;dbname=$db', '$user', '$password');
                echo 'OK';
                exit(0);
            } catch (Exception \$e) {
                exit(1);
            }
        " 2>/dev/null; then
            echo "MySQL is ready!"
            return 0
        fi
        attempt=$((attempt + 1))
        echo "  Waiting for MySQL... ($attempt/$max_attempts)"
        sleep 2
    done

    echo "Warning: MySQL not ready after $max_attempts attempts, continuing anyway..."
    return 1
}

# 检查 iTop 是否已安装
check_itop_installed() {
    if [ -f "/var/www/html/conf/production/config-itop.php" ] && [ -f "/var/www/html/env-production/autoload.php" ]; then
        echo "iTop is already installed."
        return 0
    fi
    echo "iTop is not installed yet."
    return 1
}

# 执行无人值守安装
run_unattended_install() {
    local install_xml="${ITOP_INSTALL_XML:-/var/www/html/install.xml}"
    
    if [ ! -f "$install_xml" ]; then
        echo "No install.xml found at $install_xml"
        echo "Please provide an install.xml file or complete installation via web wizard."
        return 1
    fi
    
    echo "Running unattended installation..."
    echo "Using install.xml: $install_xml"
    
    cd /var/www/html
    
    # 确保 env-production-build 目录存在
    mkdir -p /var/www/html/env-production-build
    chown -R www-data:www-data /var/www/html/env-production-build
    
    # 执行无人值守安装
    if php /var/www/html/setup/unattended-install/unattended-install.php --param-file="$install_xml" --use_itop_config; then
        echo "Unattended installation completed successfully!"
        
        # 如果编译生成了 env-production-build，复制到 env-production
        if [ -d "/var/www/html/env-production-build" ] && [ ! -f "/var/www/html/env-production/autoload.php" ]; then
            echo "Copying compiled files to env-production..."
            cp -a /var/www/html/env-production-build/* /var/www/html/env-production/ 2>/dev/null || true
        fi
        
        # 确保 env-production/autoload.php 存在
        if [ ! -f "/var/www/html/env-production/autoload.php" ] && [ -f "/var/www/html/env-production-build/autoload.php" ]; then
            cp /var/www/html/env-production-build/autoload.php /var/www/html/env-production/autoload.php
        fi
        
        # 始终修复编译产物目录权限（无人值守安装以 root 运行，产物默认归 root）
        # Apache/www-data 需要读写这些目录，否则后续 /setup/ 会报 Permission denied
        chown -R www-data:www-data /var/www/html/env-production /var/www/html/env-production-build
        chmod -R 775 /var/www/html/env-production /var/www/html/env-production-build
        
        # 配置文件权限：www-data 可写（安装向导 / 配置编辑器 / iTop 自身都需要修改它）
        if [ -f "/var/www/html/conf/production/config-itop.php" ]; then
            chown www-data:www-data /var/www/html/conf/production/config-itop.php
            chmod 664 /var/www/html/conf/production/config-itop.php
        fi

        # 如果存在 .readonly 文件，也一并移除（允许 Web 向导与 iTop 正常写入数据）
        rm -f /var/www/html/data/.readonly 2>/dev/null || true

        echo "iTop installation complete!"
        return 0
    else
        echo "Unattended installation failed!"
        echo "You can complete the installation manually via web wizard at: http://localhost:8080/setup/"
        # 即使安装失败，也修复已有产物目录的权限，便于 Web 向导继续
        chown -R www-data:www-data /var/www/html/env-production /var/www/html/env-production-build 2>/dev/null || true
        chmod -R 775 /var/www/html/env-production /var/www/html/env-production-build 2>/dev/null || true
        return 1
    fi
}

# 创建必要的目录
setup_directories() {
    echo "Setting up directories..."

    mkdir -p /var/www/html/data
    mkdir -p /var/www/html/log
    mkdir -p /var/www/html/conf/production
    mkdir -p /var/www/html/extensions
    # env-production / env-production-build 是 iTop 编译产物目录
    # 安装向导 / 无人值守安装会以 www-data 身份读写这两个目录
    # 必须确保权限正确，否则 /setup/ 会报 unlink/rmdir Permission denied
    mkdir -p /var/www/html/env-production
    mkdir -p /var/www/html/env-production-build

    # 设置权限：所有 iTop 运行期需要读写的目录都归 www-data
    chown -R www-data:www-data /var/www/html/data
    chown -R www-data:www-data /var/www/html/log
    chown -R www-data:www-data /var/www/html/conf
    chown -R www-data:www-data /var/www/html/extensions
    chown -R www-data:www-data /var/www/html/env-production
    chown -R www-data:www-data /var/www/html/env-production-build

    chmod -R 775 /var/www/html/data
    chmod -R 775 /var/www/html/log
    chmod -R 775 /var/www/html/conf
    chmod -R 775 /var/www/html/extensions
    chmod -R 775 /var/www/html/env-production
    chmod -R 775 /var/www/html/env-production-build

    # 配置文件需要 www-data 可写：安装向导 / 配置编辑器 / iTop 自身都会修改它
    if [ -f "/var/www/html/conf/production/config-itop.php" ]; then
        chown www-data:www-data /var/www/html/conf/production/config-itop.php
        chmod 664 /var/www/html/conf/production/config-itop.php
    fi

    echo "Directories configured."
}

# 生成 iTop 配置文件（如果环境变量提供）
generate_config() {
    local effective_host="${MYSQL_HOST:-${ITOP_DB_HOST:-itop-mysql}}"
    if [ -n "$effective_host" ] && [ ! -f "/var/www/html/conf/production/config-itop.php" ]; then
        echo "Generating iTop configuration..."

        local db_host="${MYSQL_HOST:-${ITOP_DB_HOST:-itop-mysql}}"
        local db_port="${MYSQL_PORT:-${ITOP_DB_PORT:-3306}}"
        local db_name="${MYSQL_DATABASE:-${ITOP_DB_NAME:-itop}}"
        local db_user="${MYSQL_USER:-${ITOP_DB_USER:-itop}}"
        local db_password="${MYSQL_PASSWORD:-${ITOP_DB_PASSWORD:-itop_password}}"

        # 创建最小化配置文件（首次运行后需要通过 Web 向导完成安装）
        cat > /var/www/html/conf/production/config-itop.php <<EOF
<?php
// iTop Configuration File - Generated by Docker
// This is a minimal config for database connection
// Complete the installation via web interface at http://localhost:8080/setup/

\$MySettings = array(
    'db_host' => '${db_host}',
    'db_port' => ${db_port},
    'db_name' => '${db_name}',
    'db_user' => '${db_user}',
    'db_pwd' => '${db_password}',
    'db_collation' => 'utf8mb4_unicode_ci',
    'db_tlsmode' => '',
    'default_language' => 'ZH CN',
    'timezone' => '${ITOP_TIMEZONE:-Asia/Shanghai}',
    'url_base' => '${ITOP_URL_BASE:-http://localhost:8080/}',
    'app_root_url' => '${ITOP_URL_BASE:-http://localhost:8080/}',
);

// Database settings for setup wizard
\$dbHost = '${db_host}';
\$dbPort = ${db_port};
\$dbName = '${db_name}';
\$dbUser = '${db_user}';
\$dbPwd = '${db_password}';
EOF
        chown www-data:www-data /var/www/html/conf/production/config-itop.php
        chmod 644 /var/www/html/conf/production/config-itop.php

        echo "Configuration generated."
    fi
}

# 设置时区
setup_timezone() {
    if [ -n "$TZ" ]; then
        echo "Setting timezone to $TZ"
        ln -snf /usr/share/zoneinfo/$TZ /etc/localtime
        echo $TZ > /etc/timezone
    fi
}

# 确保 iTop 站点配置中的 timezone 与容器时区一致
# 安装向导默认写入 Europe/Paris，会导致 SLA 截止时间整体偏移 7 小时
ensure_itop_timezone() {
    local cfg="/var/www/html/conf/production/config-itop.php"
    local tz="${ITOP_TIMEZONE:-${TZ:-Asia/Shanghai}}"
    [ -f "$cfg" ] || return 0

    echo "Ensuring iTop timezone is $tz"
    if grep -qE "'timezone'[[:space:]]*=>" "$cfg"; then
        sed -i -E "s/'timezone'[[:space:]]*=>[[:space:]]*'[^']*'/'timezone' => '$tz'/" "$cfg" 2>/dev/null || true
    elif grep -qE '[$]MySettings[[:space:]]*=[[:space:]]*array[[:space:]]*\(' "$cfg"; then
        sed -i "/[$]MySettings[[:space:]]*=[[:space:]]*array[[:space:]]*(/a\\    'timezone' => '$tz'," "$cfg" 2>/dev/null || true
    fi
}

# 确保 iTop 数据库和用户存在（如果 MySQL 已就绪但 itop 用户未创建）
ensure_itop_db() {
    local host="${MYSQL_HOST:-${ITOP_DB_HOST:-itop-mysql}}"
    local port="${MYSQL_PORT:-${ITOP_DB_PORT:-3306}}"
    local user="${MYSQL_USER:-root}"
    local password="${MYSQL_PASSWORD:-${MYSQL_ROOT_PASSWORD:-AIOPS_root_password}}"
    local db="${MYSQL_DATABASE:-${ITOP_DB_NAME:-itop_db}}"
    local itop_user="${ITOP_DB_USER:-itop}"
    local itop_password="${ITOP_DB_PASSWORD:-itop_password}"

    # 使用根账户（或 AIOPS 账户）检查并创建 itop 用户/数据库
    local admin_user="${MYSQL_ADMIN_USER:-root}"
    local admin_password="${MYSQL_ADMIN_PASSWORD:-${MYSQL_ROOT_PASSWORD:-AIOPS_root_password}}"

    if command -v mysql >/dev/null 2>&1; then
        echo "Ensuring iTop database/user exists..."
        mysql -h"$host" -P"$port" -u"$admin_user" -p"$admin_password" \
            -e "CREATE DATABASE IF NOT EXISTS \`$db\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; \
                CREATE USER IF NOT EXISTS '$itop_user'@'%' IDENTIFIED BY '$itop_password'; \
                GRANT ALL PRIVILEGES ON \`$db\`.* TO '$itop_user'@'%'; \
                FLUSH PRIVILEGES;" 2>/dev/null \
            && echo "iTop DB/user ready." \
            || echo "Warning: Could not create iTop DB/user (may already exist or no admin access)."
    fi
}

# 主流程
main() {
    setup_timezone
    setup_directories

    # 等待数据库（如果配置了）
    if [ -n "$ITOP_DB_HOST" ]; then
        wait_for_mysql || true
        # 如果 MySQL 可用，确保 itop 数据库和用户存在（处理旧数据卷未触发 init 脚本场景）
        ensure_itop_db
    fi

    # 检查安装状态
    if ! check_itop_installed; then
        # 仅在显式提供 install.xml 时才尝试无人值守安装；
        # 否则保持 conf/production 为空，交给 Web 安装向导创建配置。
        # 原因：镜像自带的 generate_config() 生成的配置缺少 $MyModules，
        # PHP 8+ 下 Config::Load() 会抛 TypeError，且该残缺配置会阻止向导覆盖。
        if [ -n "$ITOP_INSTALL_XML" ] && [ -f "$ITOP_INSTALL_XML" ]; then
            run_unattended_install || echo "Unattended install failed, falling back to web wizard."
        else
            echo "No install.xml provided: skipping config generation, use /setup/ wizard."
        fi
    fi

    # 确保退出维护/只读模式（无论安装状态如何）
    # iTop 503 错误通常由 data/.maintenance 标记文件触发
    rm -f /var/www/html/data/.maintenance /var/www/html/data/.readonly 2>/dev/null || true
    chown www-data:www-data /var/www/html/data 2>/dev/null || true

    # 修正站点时区（历史安装默认 Europe/Paris，会让 SLA 倒计时误判超时）
    ensure_itop_timezone

    echo ""
    echo "=== iTop Ready ==="
    echo "Access iTop at: ${ITOP_URL_BASE:-http://localhost:8080}"
    echo "Setup wizard: ${ITOP_URL_BASE:-http://localhost:8080}/setup/"
    echo ""

    # 启动 Apache
    exec "$@"
}

# 执行
main "$@"