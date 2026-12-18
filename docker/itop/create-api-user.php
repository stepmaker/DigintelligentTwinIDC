<?php
/**
 * 创建 iTop REST API 服务账号（仅用于本地开发环境初始化）
 * 用法：docker exec itop php /tmp/create-api-user.php
 */
require_once('/var/www/html/approot.inc.php');
require_once(APPROOT.'/application/startup.inc.php');

$sLogin = 'workorder_api';
$sPassword = 'WoApi#2026_dc3d';
$aProfiles = array(
    1024, // REST Services User
    1,    // Administrator
);

try {
    // 已存在则直接退出，保证幂等
    $oSearch = new DBObjectSearch('UserLocal');
    $oSearch->AddCondition('login', $sLogin, '=');
    $oSet = new DBObjectSet($oSearch);
    if ($oSet->Count() > 0) {
        echo "EXISTS: user already exists, skip\n";
        exit(0);
    }

    $oUser = MetaModel::NewObject('UserLocal');
    $oUser->Set('login', $sLogin);
    $oUser->Set('password', $sPassword);
    $oUser->Set('language', 'ZH CN');
    $oUser->Set('status', 'enabled');
    $oUser->Set('expiration', 'never_expire');

    // profile_list 是 AttributeLinkedSetIndirect，必须塞入关联对象 URP_UserProfile
    $oLinkSet = $oUser->Get('profile_list');
    foreach ($aProfiles as $iProfileId) {
        $oLink = MetaModel::NewObject('URP_UserProfile');
        $oLink->Set('profileid', $iProfileId);
        $oLinkSet->AddItem($oLink);
    }
    $oUser->Set('profile_list', clone $oLinkSet);

    $iId = $oUser->DBInsert();
    UserRights::FlushPrivileges();

    echo "OK: created UserLocal id={$iId} login={$sLogin}\n";
} catch (Throwable $e) {
    echo "ERROR: ".get_class($e).": ".$e->getMessage()."\n";
    exit(1);
}
