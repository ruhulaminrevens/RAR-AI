<?php
/** Deleting the plugin removes the staff chats it stored. Product descriptions stay as they are. */
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

global $wpdb;
$wpdb->query( "DROP TABLE IF EXISTS {$wpdb->prefix}rar_ai_bot_log" ); // phpcs:ignore WordPress.DB
delete_option( 'rar_ai_bot_schema' );
delete_option( 'rar_ai_shop_on' );
delete_option( 'rar_ai_bot_taught' );
delete_metadata( 'user', 0, 'rar_ai_bot_hello', '', true );
delete_metadata( 'user', 0, 'rar_ai_bot_lang', '', true );
