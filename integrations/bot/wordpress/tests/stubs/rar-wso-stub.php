<?php
/**
 * Test stand-in for the /staff app of "RAR Woo Stock & Order" 1.6.0, copied into mu-plugins by tests/rar-ai-staff-app.test.js only.
 * It does what matters for the bot: its own page with no wp_footer, output buffers dropped, a nonce-based Content-Security-Policy
 * passed through the rar_wso_csp filter, the microphone turned off, and access by the rar_wso_access capability.
 */
defined( 'ABSPATH' ) || exit;

class RAR_WSO_Plugin {
	public static function can( $cap ) {
		return current_user_can( 'manage_woocommerce' ) || current_user_can( $cap );
	}
}

add_action( 'init', static function () {
	if ( ! get_role( 'rar_wso_staff' ) ) {
		add_role( 'rar_wso_staff', 'Staff', array( 'read' => true, 'rar_wso_access' => true, 'rar_wso_manage_stock' => true, 'rar_wso_create_orders' => true, 'rar_wso_adjust_price' => true ) );
	}
	add_rewrite_tag( '%rar_wso_app%', '([0-9]+)' );
	add_rewrite_rule( '^staff/?$', 'index.php?rar_wso_app=1', 'top' );
} );

add_action( 'template_redirect', static function () {
	if ( ! get_query_var( 'rar_wso_app' ) ) {
		return;
	}
	while ( ob_get_level() > 0 && @ob_end_clean() ) { // phpcs:ignore
	}
	$nonce = rtrim( strtr( base64_encode( random_bytes( 18 ) ), '+/', '-_' ), '=' );
	header( 'Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()' );
	header( 'Content-Security-Policy: ' . apply_filters( 'rar_wso_csp', "default-src 'self'; script-src 'self' 'nonce-$nonce'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'", $nonce ) );
	if ( ! is_user_logged_in() ) {
		echo '<!doctype html><html><body><h1>Staff login</h1></body></html>';
		exit;
	}
	if ( ! RAR_WSO_Plugin::can( 'rar_wso_access' ) ) {
		status_header( 403 );
		echo '<!doctype html><html><body><h1>Access denied</h1></body></html>';
		exit;
	}
	echo '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Staff app</title></head><body><h1 id="app">Staff app</h1>'
		. '<script nonce="' . esc_attr( $nonce ) . '">window.RARWSO={ok:1};</script><script>window.__blocked=1;</script></body></html>';
	exit;
}, 0 );
