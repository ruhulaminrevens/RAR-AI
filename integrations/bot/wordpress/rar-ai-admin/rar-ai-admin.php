<?php
/**
 * Plugin Name: RAR-AI Admin Launcher
 * Description: RAR-AI bot for signed-in shop staff (a draggable robot with a small chat and a voice mode), an optional sales helper for shoppers (off until turned on), and a link to RAR-AI in the Tools menu.
 * Version: 2.10.0
 * Requires at least: 6.4
 * Requires PHP: 7.4
 * License: GPL-2.0-or-later
 */
defined( 'ABSPATH' ) || exit;

define( 'RAR_AI_BOT_VERSION', '2.10.0' );
define( 'RAR_AI_BOT_FILE', __FILE__ );
require_once __DIR__ . '/includes/class-rar-ai-bot-store.php';
require_once __DIR__ . '/includes/class-rar-ai-bot-answers.php';
require_once __DIR__ . '/includes/class-rar-ai-talk.php';
require_once __DIR__ . '/includes/class-rar-ai-bot.php';
require_once __DIR__ . '/includes/class-rar-ai-shop-sense.php';
require_once __DIR__ . '/includes/class-rar-ai-parent.php';
require_once __DIR__ . '/includes/class-rar-ai-shop-answers.php';
require_once __DIR__ . '/includes/class-rar-ai-shop.php';
RAR_AI_Bot::init();
RAR_AI_Shop::init();
add_action( 'admin_post_rar_ai_taught', array( 'RAR_AI_Talk', 'save' ) );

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
            <?php RAR_AI_Shop::form(); ?>
            <?php RAR_AI_Talk::form(); ?>
        </div>
        <?php
    } );
} );
