<?php
/**
 * Plugin Name: RAR-AI Admin Launcher
 * Description: Open a separate RAR-AI session from the WordPress Tools menu.
 */
defined( 'ABSPATH' ) || exit;

add_action( 'admin_menu', static function () {
    add_management_page( 'RAR-AI', 'RAR-AI', 'manage_options', 'rar-ai-admin', static function () {
        if ( ! current_user_can( 'manage_options' ) ) {
            wp_die( esc_html__( 'Access denied.', 'rar-ai-admin' ), '', array( 'response' => 403 ) );
        }
        ?>
        <div class="wrap">
            <h1>RAR-AI</h1>
            <p>নিজের RAR-AI অ্যাকাউন্টে খুলুন। কোনো অর্ডার বা গ্রাহকের তথ্য পাঠানো হবে না।</p>
            <a class="button button-primary" href="https://rar-ai.sunmark.workers.dev/chat#wordpress"
               target="_blank" rel="noopener noreferrer">Open RAR-AI ↗</a>
        </div>
        <?php
    } );
} );
