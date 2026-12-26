<?php
/**
 * Loads the bot for signed-in shop staff and answers its REST calls.
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Bot {

	const NS = 'rar-ai-bot/v1';

	public static function init() {
		register_activation_hook( RAR_AI_BOT_FILE, array( 'RAR_AI_Bot_Store', 'maybe_install' ) );
		add_action( 'admin_init', array( 'RAR_AI_Bot_Store', 'maybe_install' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_action( 'deleted_user', array( 'RAR_AI_Bot_Store', 'delete_user' ) );
		add_filter( 'rar_wso_csp', array( __CLASS__, 'staff_app' ), 10, 2 );
	}

	/** Shop staff only: Administrator and Shop manager by default. Shoppers and editors get nothing. */
	public static function allowed() {
		return is_user_logged_in() && class_exists( 'WooCommerce' ) && current_user_can( 'edit_products' ) && current_user_can( 'edit_shop_orders' );
	}

	/** Staff of the RAR Woo Stock & Order app (/staff) without those rights: a bot for product prices and stock only, on /staff only. */
	public static function limited() {
		return ! self::allowed() && is_user_logged_in() && class_exists( 'WooCommerce' ) && current_user_can( 'rar_wso_access' );
	}

	public static function may_chat() {
		return self::allowed() || self::limited();
	}

	private static function config( array $where ) {
		return array(
			'rest'    => esc_url_raw( rest_url( self::NS ) ),
			'nonce'   => wp_create_nonce( 'wp_rest' ),
			'uid'     => get_current_user_id(),
			'name'    => wp_get_current_user()->display_name,
			'where'   => $where,
			'limited' => self::limited(),
			'lang'    => RAR_AI_Bot_Answers::lang(),
		);
	}

	/**
	 * The /staff app of RAR Woo Stock & Order prints its own page (no wp_footer) under a strict Content-Security-Policy.
	 * Its CSP filter hands over the page's nonce, so the bot's two script tags can carry it; nothing else in that policy changes.
	 * The app also turns the microphone off for the page; it is allowed for this site only, so the voice mode works there.
	 */
	public static function staff_app( $policy, $nonce ) {
		static $done = false;
		if ( $done || ! $nonce || ! get_query_var( 'rar_wso_app' ) || ! self::may_chat() || ! class_exists( 'RAR_WSO_Plugin' ) || ! RAR_WSO_Plugin::can( 'rar_wso_access' )
			|| RAR_AI_Bot_Store::SCHEMA !== get_option( 'rar_ai_bot_schema' ) || ! apply_filters( 'rar_ai_bot_on_staff_app', true ) ) {
			return $policy;
		}
		$done = true;
		if ( ! headers_sent() ) {
			header( 'Permissions-Policy: camera=(), microphone=(self), geolocation=(), payment=(), usb=()' );
		}
		$attr = ' nonce="' . esc_attr( $nonce ) . '" data-no-optimize="1" data-no-defer="1" data-no-minify="1" data-cfasync="false"';
		$tags = '<script' . $attr . '>window.RAR_AI_BOT = ' . wp_json_encode( self::config( array( 'title' => 'Staff app', 'product' => 0, 'order' => 0 ) ), JSON_HEX_TAG | JSON_HEX_AMP ) . ';</script>'
			. '<script' . $attr . ' defer src="' . esc_url( add_query_arg( 'ver', RAR_AI_BOT_VERSION, plugins_url( 'assets/bot.js', RAR_AI_BOT_FILE ) ) ) . '"></script>';
		ob_start(
			static function ( $html ) use ( $tags ) {
				$at = strripos( $html, '</body>' );
				return false === $at ? $html . $tags : substr_replace( $html, $tags, $at, 0 );
			}
		);
		return $policy;
	}

	public static function enqueue() {
		if ( ! self::allowed() || is_customize_preview() || RAR_AI_Bot_Store::SCHEMA !== get_option( 'rar_ai_bot_schema' ) ) {
			return;
		}
		$where = array( 'title' => '', 'product' => 0, 'order' => 0 );
		if ( is_admin() ) {
			$screen         = get_current_screen();
			$where['title'] = html_entity_decode( wp_strip_all_tags( get_admin_page_title() ), ENT_QUOTES, 'UTF-8' );
			$post           = get_post();
			if ( $screen && 'product' === $screen->id && $post ) {
				$where['product'] = $post->ID;
			} elseif ( $screen && in_array( $screen->id, array( 'shop_order', 'woocommerce_page_wc-orders' ), true ) ) {
				$where['order'] = isset( $_GET['id'] ) ? absint( $_GET['id'] ) : ( 'shop_order' === $screen->id && $post ? $post->ID : 0 ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only page hint, checked again on use.
			}
		} else {
			$where['title'] = html_entity_decode( wp_strip_all_tags( is_front_page() ? get_bloginfo( 'name' ) : ( is_singular() ? get_the_title() : wp_get_document_title() ) ), ENT_QUOTES, 'UTF-8' );
			if ( function_exists( 'is_product' ) && is_product() ) {
				$where['product'] = get_queried_object_id();
			}
		}
		// This page now carries one user's name and nonce: LiteSpeed must not store it, or merge the inline part into a shared file.
		do_action( 'litespeed_control_set_nocache', 'rar-ai bot: signed-in staff' );
		add_filter( 'wp_script_attributes', array( __CLASS__, 'no_optimize' ) );
		add_filter( 'wp_inline_script_attributes', array( __CLASS__, 'no_optimize' ) );
		wp_enqueue_script( 'rar-ai-bot', plugins_url( 'assets/bot.js', RAR_AI_BOT_FILE ), array(), RAR_AI_BOT_VERSION, true );
		wp_add_inline_script( 'rar-ai-bot', 'window.RAR_AI_BOT = ' . wp_json_encode( self::config( $where ), JSON_HEX_TAG | JSON_HEX_AMP ) . ';', 'before' );
	}

	public static function no_optimize( $attr ) {
		if ( isset( $attr['id'] ) && 0 === strpos( $attr['id'], 'rar-ai-bot-js' ) ) {
			$attr['data-no-optimize'] = '1';
		}
		return $attr;
	}

	public static function routes() {
		$one = array( 'id' => array( 'type' => 'integer', 'required' => true, 'minimum' => 1 ) );
		foreach ( array(
			array( '/log', 'GET', 'log', array() ),
			array( '/log', 'DELETE', 'clear', array() ),
			array( '/hello', 'POST', 'hello', array() ),
			array(
				'/ask',
				'POST',
				'ask',
				array(
					'text'    => array( 'type' => 'string', 'required' => true, 'minLength' => 1, 'maxLength' => 2000 ),
					'voice'   => array( 'type' => 'boolean', 'default' => false ),
					'title'   => array( 'type' => 'string', 'default' => '', 'maxLength' => 200 ),
					'product' => array( 'type' => 'integer', 'default' => 0 ),
					'order'   => array( 'type' => 'integer', 'default' => 0 ),
				),
			),
			array( '/approve', 'POST', 'approve', $one ),
			array( '/discard', 'POST', 'discard', $one ),
			array( '/undo', 'POST', 'undo', $one ),
		) as $r ) {
			register_rest_route(
				self::NS,
				$r[0],
				array( 'methods' => $r[1], 'callback' => array( __CLASS__, $r[2] ), 'permission_callback' => array( __CLASS__, in_array( $r[2], array( 'approve', 'discard', 'undo' ), true ) ? 'allowed' : 'may_chat' ), 'args' => $r[3] )
			);
		}
	}

	private static function send( $data ) {
		$res = new WP_REST_Response( $data );
		$res->header( 'Cache-Control', 'no-store, private' );
		$res->header( 'X-LiteSpeed-Cache-Control', 'no-cache' );
		return $res;
	}

	public static function log() {
		return self::send( array( 'uid' => get_current_user_id(), 'log' => RAR_AI_Bot_Store::recent() ) );
	}

	public static function clear() {
		RAR_AI_Bot_Store::clear();
		return self::send( array( 'log' => array() ) );
	}

	/** Greets once a day, by name; signing in again the same day goes on with the chat as it is. */
	public static function hello() {
		$key  = current_time( 'Y-m-d' );
		$user = get_current_user_id();
		if ( get_user_meta( $user, 'rar_ai_bot_hello', true ) !== $key ) {
			$back = (bool) RAR_AI_Bot_Store::recent( 1 );
			update_user_meta( $user, 'rar_ai_bot_hello', $key );
			$a = new RAR_AI_Bot_Answers( array(), self::limited() );
			RAR_AI_Bot_Store::add( 'bot', $a->welcome( $back ) );
		}
		return self::log();
	}

	public static function ask( WP_REST_Request $req ) {
		$text = trim( sanitize_textarea_field( $req['text'] ) );
		if ( '' === $text ) {
			return new WP_Error( 'rar_ai_empty', 'Empty message.', array( 'status' => 400 ) );
		}
		$recent  = RAR_AI_Bot_Store::recent( 24 );
		$answers = new RAR_AI_Bot_Answers( array( 'title' => sanitize_text_field( $req['title'] ), 'product' => (int) $req['product'], 'order' => (int) $req['order'] ), self::limited(), $recent );
		$me      = RAR_AI_Bot_Store::add( 'me', $text, $req['voice'] );
		$a       = $answers->answer( $text );
		if ( $answers->missed() && RAR_AI_Parent::ready( 'staff' ) ) { // T164: RAR-AI answers what the rules could not.
			$turns = array();
			foreach ( array_slice( $recent, -6 ) as $m ) {
				$turns[] = array( 'who' => $m['me'] ? 'user' : 'bot', 'text' => mb_substr( (string) $m['t'], 0, 400 ) );
			}
			$got = RAR_AI_Parent::ask( $text, RAR_AI_Bot_Answers::lang(), $answers->role(), $turns, $answers->parent_facts( $text ), 'staff' );
			if ( $got && '' !== $got['text'] ) {
				$a = array( 't' => $got['text'], 'src' => 'RAR-AI' );
			}
		}
		$meta    = array_intersect_key( $a, array_flip( array( 'src', 'link', 'draft' ) ) );
		$bot     = RAR_AI_Bot_Store::add( 'bot', $a['t'], $req['voice'], $meta, isset( $a['draft'] ) ? 'new' : '' );
		return self::send( array( 'log' => array( $me, $bot ), 'go' => isset( $a['go'] ) ? $a['go'] : null, 'lang' => RAR_AI_Bot_Answers::lang() ) );
	}

	/** @return array|WP_Error Row, its meta and the product, when this user may edit it. */
	private static function draft( $id ) {
		$row   = RAR_AI_Bot_Store::get( $id );
		$meta  = $row ? json_decode( (string) $row['meta'], true ) : array();
		$pid   = isset( $meta['draft']['product'] ) ? (int) $meta['draft']['product'] : 0;
		$thing = $pid ? wc_get_product( $pid ) : null;
		if ( ! $thing ) {
			return new WP_Error( 'rar_ai_gone', 'এই খসড়া আর নেই।', array( 'status' => 404 ) );
		}
		if ( ! current_user_can( 'edit_post', $pid ) ) {
			return new WP_Error( 'rar_ai_denied', 'এই product বদলানোর অনুমতি আপনার নেই।', array( 'status' => 403 ) );
		}
		return array( $row, $meta, $thing );
	}

	/** The only thing the bot can change on the site: one product's description, after a press on Approve. */
	public static function approve( WP_REST_Request $req ) {
		$d = self::draft( $req['id'] );
		if ( is_wp_error( $d ) ) {
			return $d;
		}
		list( $row, $meta, $product ) = $d;
		$now = $product->get_description( 'edit' );
		if ( ! hash_equals( $meta['draft']['was'], md5( $now ) ) ) {
			return new WP_Error( 'rar_ai_changed', 'খসড়ার পরে এই product-এর description অন্য কেউ বদলেছে, তাই সেভ করিনি। নতুন খসড়া চান।', array( 'status' => 409 ) );
		}
		if ( ! RAR_AI_Bot_Store::claim( $row['id'], 'new', 'ok' ) ) {
			return new WP_Error( 'rar_ai_done', 'এটা আগেই করা হয়েছে।', array( 'status' => 409 ) );
		}
		$meta['draft']['before'] = $now;
		RAR_AI_Bot_Store::set_meta( $row['id'], $meta );
		$product->set_description( wp_kses_post( $meta['draft']['text'] ) );
		$product->save();
		$meta['draft']['after'] = md5( wc_get_product( $product->get_id() )->get_description( 'edit' ) );
		RAR_AI_Bot_Store::set_meta( $row['id'], $meta );
		return self::one( $row['id'] );
	}

	/** Puts the earlier description back, unless someone has edited it since. */
	public static function undo( WP_REST_Request $req ) {
		$d = self::draft( $req['id'] );
		if ( is_wp_error( $d ) ) {
			return $d;
		}
		list( $row, $meta, $product ) = $d;
		if ( ! isset( $meta['draft']['before'], $meta['draft']['after'] ) || md5( $product->get_description( 'edit' ) ) !== $meta['draft']['after'] ) {
			return new WP_Error( 'rar_ai_changed', 'এর পরে description আবার বদলানো হয়েছে, তাই ফেরত আনিনি।', array( 'status' => 409 ) );
		}
		if ( ! RAR_AI_Bot_Store::claim( $row['id'], 'ok', 'undone' ) ) {
			return new WP_Error( 'rar_ai_done', 'এটা আগেই করা হয়েছে।', array( 'status' => 409 ) );
		}
		$product->set_description( $meta['draft']['before'] );
		$product->save();
		return self::one( $row['id'] );
	}

	public static function discard( WP_REST_Request $req ) {
		RAR_AI_Bot_Store::claim( $req['id'], 'new', 'no' );
		return self::one( $req['id'] );
	}

	private static function one( $id ) {
		$row = RAR_AI_Bot_Store::get( $id );
		return $row ? self::send( array( 'log' => array( RAR_AI_Bot_Store::view( $row ) ) ) ) : new WP_Error( 'rar_ai_gone', 'এই খসড়া আর নেই।', array( 'status' => 404 ) );
	}
}
