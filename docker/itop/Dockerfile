# iTop 修补镜像
# 基于本地导入的 itop:latest，仅替换 entrypoint 脚本
# 修补点：禁止镜像自带的 generate_config() 生成缺少 $MyModules 的残缺配置
#         （PHP 8+ 下会触发 TypeError，且该文件会阻止 Web 安装向导写入）
FROM itop:latest

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# DC3D 原生扩展字段（Rack/Server/NetworkDevice/Incident/Change）
# 安装/升级时由 iTop setup 编译 datamodel.dc3d-ext.xml 并写入数据库
COPY extensions/dc3d-ext /var/www/html/extensions/dc3d-ext
