<?php
/**
 * The bot for shoppers. Off until an administrator turns it on under Tools > RAR-AI.
 * The page code is the same for every visitor (no name, no nonce), so page caches may keep it.
 * Nothing a visitor types is stored on the server: the chat stays in that browser tab. A question the rules
 * cannot answer may go on to RAR-AI (T163, RAR_AI_Parent) with the last lines of the chat and public product
 * facts, never a phone number or an email address.
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Shop {

	const NS       = 'rar-ai-shop/v1';
	const OPTION   = 'rar_ai_shop_on';
	const PER_MIN  = 40; // Questions per minute from one address; phones on one mobile network can share an address.

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_action( 'admin_post_rar_ai_shop', array( __CLASS__, 'save' ) );
	}

	public static function on() {
		return 'yes' === get_option( self::OPTION, 'no' ) && class_exists( 'WooCommerce' );
	}

	public static function enqueue() {
		if ( ! self::on() || RAR_AI_Bot::allowed() || is_customize_preview() || is_checkout() || is_account_page() ) {
			return;
		}
		wp_enqueue_script( 'rar-ai-shop', plugins_url( 'assets/bot.js', RAR_AI_BOT_FILE ), array(), RAR_AI_BOT_VERSION, array( 'in_footer' => true, 'strategy' => 'defer' ) );
		wp_add_inline_script(
			'rar-ai-shop',
			'window.RAR_AI_BOT = ' . wp_json_encode(
				array(
					'shop'     => true,
					'uid'      => 'shop',
					'rest'     => esc_url_raw( rest_url( self::NS ) ),
					'cart'     => esc_url_raw( rest_url( 'wc/store/v1/cart' ) ),
					'cartUrl'  => wc_get_cart_url(),
					'checkout' => wc_get_checkout_url(),
					'name'     => html_entity_decode( get_bloginfo( 'name' ), ENT_QUOTES, 'UTF-8' ),
					'where'    => array( 'title' => '', 'product' => is_product() ? get_queried_object_id() : 0, 'order' => 0 ),
				),
				JSON_HEX_TAG | JSON_HEX_AMP
			) . ';',
			'before'
		);
	}

	public static function routes() {
		if ( ! self::on() ) {
			return;
		}
		register_rest_route(
			self::NS,
			'/ask',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'ask' ),
				'permission_callback' => '__return_true', // Public on purpose: it reads only what the shop shows to everyone.
				'args'                => array(
					'text'    => array( 'type' => 'string', 'required' => true, 'minLength' => 1, 'maxLength' => 300 ),
					'lang'    => array( 'type' => 'string', 'default' => 'bn', 'enum' => array( 'bn', 'en' ) ),
					'product' => array( 'type' => 'integer', 'default' => 0 ),
					'seen'    => array( 'type' => 'array', 'default' => array(), 'maxItems' => RAR_AI_Shop_Answers::MAX, 'items' => array( 'type' => 'integer' ) ),
					// So that "1000-এর মধ্যে" and "aro dekhan" go on with the search before; neither is stored.
					'last'    => array( 'type' => 'string', 'default' => '', 'maxLength' => 300 ),
					'shown'   => array( 'type' => 'array', 'default' => array(), 'maxItems' => 60, 'items' => array( 'type' => 'integer' ) ),
					// The last lines of this tab's chat, for RAR-AI when the rules cannot answer (T163); not stored.
					'turns'   => array(
						'type'     => 'array',
						'default'  => array(),
						'maxItems' => 6,
						'items'    => array(
							'type'       => 'object',
							'properties' => array(
								'who'  => array( 'type' => 'string', 'enum' => array( 'user', 'bot' ) ),
								'text' => array( 'type' => 'string', 'maxLength' => 400 ),
							),
						),
					),
				),
			)
		);
	}

	/**
	 * The visitor's address for the limit. REMOTE_ADDR by default, because a header can be typed by anyone.
	 * Behind Cloudflare (REMOTE_ADDR is one of Cloudflare's own addresses) CF-Connecting-IP is used, since only Cloudflare can send from there.
	 * A host whose proxy puts every visitor on one REMOTE_ADDR can set the right one with the rar_ai_shop_client_ip filter.
	 */
	public static function client_ip() {
		$ip = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
		if ( ! empty( $_SERVER['HTTP_CF_CONNECTING_IP'] ) && self::from_cloudflare( $ip ) ) {
			$cf = sanitize_text_field( wp_unslash( $_SERVER['HTTP_CF_CONNECTING_IP'] ) );
			$ip = filter_var( $cf, FILTER_VALIDATE_IP ) ? $cf : $ip;
		}
		return (string) apply_filters( 'rar_ai_shop_client_ip', $ip );
	}

	/** Cloudflare's published ranges (cloudflare.com/ips, December 2026). */
	private static function from_cloudflare( $ip ) {
		$v4 = array( '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22' );
		$v6 = array( '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32' );
		$bin = @inet_pton( $ip ); // phpcs:ignore WordPress.PHP.NoSilencedErrors -- a bad address is simply not Cloudflare.
		if ( false === $bin ) {
			return false;
		}
		foreach ( 4 === strlen( $bin ) ? $v4 : $v6 as $range ) {
			list( $net, $bits ) = explode( '/', $range );
			$n     = inet_pton( $net );
			$bytes = intdiv( (int) $bits, 8 );
			$rest  = (int) $bits % 8;
			if ( substr( $bin, 0, $bytes ) === substr( $n, 0, $bytes ) && ( ! $rest || ( ( ord( $bin[ $bytes ] ) ^ ord( $n[ $bytes ] ) ) >> ( 8 - $rest ) ) === 0 ) ) {
				return true;
			}
		}
		return false;
	}

	private static function too_many() {
		$key = 'rar_ai_shop_' . substr( wp_hash( self::client_ip() . gmdate( 'YmdHi' ) ), 0, 20 ); // The address itself is not stored.
		$n   = (int) get_transient( $key );
		set_transient( $key, $n + 1, 2 * MINUTE_IN_SECONDS );
		return $n >= (int) apply_filters( 'rar_ai_shop_per_minute', self::PER_MIN );
	}

	public static function ask( WP_REST_Request $req ) {
		$text = trim( sanitize_textarea_field( $req['text'] ) );
		if ( '' === $text ) {
			return new WP_Error( 'rar_ai_empty', 'কিছু লিখুন।', array( 'status' => 400 ) );
		}
		if ( self::too_many() ) {
			return new WP_Error( 'rar_ai_slow', 'অনেক প্রশ্ন একসাথে এসেছে। এক মিনিট পরে আবার চেষ্টা করুন।', array( 'status' => 429 ) );
		}
		$a   = new RAR_AI_Shop_Answers( (int) $req['product'], (array) $req['seen'], $req['lang'], sanitize_text_field( (string) $req['last'] ), (array) $req['shown'] );
		$ans = $a->answer( $text );
		if ( $a->missed() && RAR_AI_Parent::ready() ) {
			$ans = self::parent( $a, $text, (array) $req['turns'], $ans );
		}
		$res = new WP_REST_Response( $ans + array( 'lang' => $a->lang() ) );
		$res->header( 'Cache-Control', 'no-store, private' );
		$res->header( 'X-LiteSpeed-Cache-Control', 'no-cache' );
		return $res;
	}

	/**
	 * RAR-AI answers what the rules could not (T163). Its picks become product cards only when they are among
	 * the products sent and still visible; anything else keeps the rules' answer.
	 */
	private static function parent( RAR_AI_Shop_Answers $a, $text, array $turns, array $ans ) {
		$lines = array();
		foreach ( array_slice( $turns, -6 ) as $t ) {
			if ( is_array( $t ) && isset( $t['who'], $t['text'] ) && in_array( $t['who'], array( 'user', 'bot' ), true ) ) {
				$line = trim( sanitize_textarea_field( (string) $t['text'] ) );
				if ( '' !== $line ) {
					$lines[] = array( 'who' => $t['who'], 'text' => mb_substr( $line, 0, 400 ) );
				}
			}
		}
		$facts = $a->facts( $text );
		$got   = RAR_AI_Parent::ask( $text, $a->lang(), 'customer', $lines, $facts );
		if ( ! $got || '' === $got['text'] ) {
			return $ans;
		}
		$sent  = array_filter( array_column( $facts, 'id' ) );
		$picks = array_values( array_intersect( $got['picks'], $sent ) );
		$out   = $a->cards_for( $picks );
		return array(
			't'     => $got['text'],
			'cards' => $out,
			'links' => array(),
			'ai'    => true,
		);
	}

	/* ---------- the switch on Tools > RAR-AI ---------- */

	public static function form() {
		?>
		<h2>Customer bot (test version)</h2>
		<p>চালু করলে site-এর ক্রেতারা একটা robot দেখবেন। সে product খুঁজে দেয়, দাম, offer, delivery আর payment-এর কথা বলে, চাইলে cart-এ দেয় আর ক্রেতার দেওয়া ঠিকানা checkout-এ বসিয়ে দেয়। Order সে নিজে করে না, আর অন্য order, ক্রেতা, লাভ বা বিক্রির হিসাব দেখে না।</p>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="rar_ai_shop">
			<?php wp_nonce_field( 'rar_ai_shop' ); ?>
			<p><label><input type="checkbox" name="on" value="yes" <?php checked( self::on() ); ?>> Customer bot চালু</label></p>
			<p class="description">RAR-AI সংযোগ: <?php echo RAR_AI_Parent::ready() ? 'চালু। নিজের নিয়মে উত্তর না পেলে bot প্রশ্ন, chat-এর শেষ কয়েকটা কথা আর product-এর public তথ্য RAR-AI-কে পাঠায় (phone বা email কখনো না)। RAR-AI owner-এর paid Gemini দিয়ে উত্তর দেয় আর মাসের সীমায় থামে।' : 'বন্ধ (wp-config.php-এ RAR_AI_PARENT_URL, RAR_AI_PARENT_ID আর RAR_AI_PARENT_SECRET নেই)। Bot শুধু নিজের নিয়মে উত্তর দেয়।'; ?></p>
			<?php submit_button( 'Save' ); ?>
			<p class="description">বদলানোর পরে page cache একবার purge করুন, নাহলে পুরনো পেজ কিছুক্ষণ থাকতে পারে।</p>
		</form>
		<?php
	}

	public static function save() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'Access denied.', 'rar-ai-admin' ), '', array( 'response' => 403 ) );
		}
		check_admin_referer( 'rar_ai_shop' );
		update_option( self::OPTION, isset( $_POST['on'] ) ? 'yes' : 'no', true );
		wp_safe_redirect( admin_url( 'tools.php?page=rar-ai-admin' ) );
		exit;
	}
}
