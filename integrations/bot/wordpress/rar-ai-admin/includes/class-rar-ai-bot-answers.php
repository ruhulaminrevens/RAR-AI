<?php
/**
 * Turns a question into an answer from this shop's own data. Rules only: no AI model is called and nothing leaves the site.
 * Every figure comes from WooCommerce tables. Shoppers' names, phones and addresses are never read into an answer.
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Bot_Answers {

	const TONGUE = array( 'en' => '(?:english|inglish|engreji|ইংরেজি|ইংরেজী|ইংলিশ)', 'bn' => '(?:bangla|bengali|বাংলা)' );
	const SAY    = 'বল|উত্তর|কথা|bol|kotha|uttor|answer|reply|speak|talk|tell|switch';

	/** @var array Page the user is on: title, product, order (ids are only hints and are checked before use). */
	private $where;
	/** @var bool Answer in Bangla? */
	private $bn = true;

	/** @var bool Staff of the /staff app without shop-manager rights: products, prices and stock only. */
	private $limited;

	public function __construct( array $where, $limited = false ) {
		$this->where   = $where + array( 'title' => '', 'product' => 0, 'order' => 0 );
		$this->limited = (bool) $limited;
		$this->bn      = 'bn' === self::lang();
	}

	/** A product this user may hear about: one they may edit, or for limited staff a published one. */
	private function can_see( $id ) {
		return $this->limited ? 'publish' === get_post_status( $id ) && 'product' === get_post_type( $id ) : current_user_can( 'edit_post', $id );
	}

	/* ---------- text helpers ---------- */

	/** Bangla ড় ঢ় য় have two spellings in Unicode; use one. */
	public static function nc( $s ) {
		return str_replace( array( "\u{09DC}", "\u{09DD}", "\u{09DF}" ), array( "\u{09A1}\u{09BC}", "\u{09A2}\u{09BC}", "\u{09AF}\u{09BC}" ), $s );
	}

	public static function clean( $s ) {
		$s = strtr( mb_strtolower( self::nc( $s ), 'UTF-8' ), array( '০' => '0', '১' => '1', '২' => '2', '৩' => '3', '৪' => '4', '৫' => '5', '৬' => '6', '৭' => '7', '৮' => '8', '৯' => '9' ) );
		return trim( preg_replace( '/[।,?!"\'“”‘’()#:;\s]+|\.(?=\s|$)/u', ' ', $s ) );
	}

	public static function has( $q, $pattern ) {
		return 1 === preg_match( '/' . self::nc( $pattern ) . '/iu', $q );
	}

	/** Which language to answer in from now on, when the message asks for one in words ("English-এ বলো", "বাংলায় বলবে"); null when it does not. */
	public static function tongue( $q ) {
		if ( self::has( $q, 'description|ডেসক্রিপশন|ডিসক্রিপশন|বর্ণনা|বিবরণ|খসড়া|draft' ) ) {
			return null; // The language of a text for the shop, not of the chat.
		}
		$say  = self::has( $q, self::SAY );
		$no   = array();
		$yes  = array();
		foreach ( self::TONGUE as $k => $l ) {
			$no[ $k ]  = self::has( $q, $l . '\S*( \S+){0,2} (না|নয়|na|noy)( |$)|\b(don t|dont|not|no|stop) ([a-z]+ ){0,3}' . $l );
			$yes[ $k ] = ! $no[ $k ] && ( self::has( $q, '^((only|full|in|শুধু) )?' . $l . '(তে|য়|ে|y)?( (please|plz|only))?$' ) || ( $say && self::has( $q, '\b(in|to|only|speak) ' . $l . '|' . $l . '[- ]?(এ|তে|ে|য়|e|te|y|ay)( |$)' ) ) );
		}
		if ( ! $say && ! $yes['en'] && ! $yes['bn'] ) {
			return null;
		}
		if ( self::has( $q, 'mix|মিশ' ) && self::has( $q, self::TONGUE['bn'] . '|' . self::TONGUE['en'] ) ) {
			return 'bn';
		}
		if ( $yes['en'] !== $yes['bn'] ) {
			return $yes['en'] ? 'en' : 'bn';
		}
		return $no['en'] ? 'bn' : ( $no['bn'] ? 'en' : null );
	}

	/** Is that wish all the message says? */
	public static function only_tongue( $q ) {
		$skip = self::TONGUE['en'] . '|' . self::TONGUE['bn'] . '|^(' . self::SAY . ')|^(এ|তে|e|te|এখন|থেকে|এরপর|সব|সবসময়|সাথে|আর|আমার|আমাকে|তুমি|আপনি|শুধু|দাও|দিন|দিও|দিবে|দিবেন|দেবে|দেবেন|কর|করো|করুন|না|নয়|ekhon|theke|sob|amar|amake|sathe|dao|din|diben|koro|korun|na|in|to|only|full|please|plz|now|on|from|me|with|always|can|you|don|t|do|not|mix|মিশিয়ে)$';
		return 2 > count( array_filter( explode( ' ', $q ), static function ( $w ) use ( $skip ) {
			return ! self::has( $w, $skip );
		} ) );
	}

	public static function tongue_set( $lang ) {
		return 'en' === $lang ? 'All right, I will answer in English from now on. To change back, say "বাংলায় বলো".' : 'ঠিক আছে, এখন থেকে বাংলায় বলব।';
	}

	/** Answers are in Bangla, with the usual English terms, whatever language the question is in; in English only after this user asked for it. */
	public static function lang() {
		return 'en' === get_user_meta( get_current_user_id(), 'rar_ai_bot_lang', true ) ? 'en' : 'bn';
	}

	private function t( $bn, $en ) {
		return $this->bn ? $bn : $en;
	}

	public static function tk( $n ) {
		$s    = number_format( abs( (float) $n ), 0, '.', '' );
		$tail = substr( $s, -3 );
		$head = substr( $s, 0, -3 );
		return '৳' . "\u{00A0}" . ( '' === $head || false === $head ? $tail : preg_replace( '/\B(?=(\d{2})+(?!\d))/', ',', $head ) . ',' . $tail );
	}

	private function name() {
		return wp_get_current_user()->display_name;
	}

	private function daypart() {
		$h = (int) current_time( 'G' );
		if ( $h >= 5 && $h < 12 ) {
			return $this->t( 'শুভ সকাল', 'Good morning' );
		}
		if ( $h >= 12 && $h < 17 ) {
			return $this->t( 'শুভ দুপুর', 'Good afternoon' );
		}
		return $h >= 17 && $h < 20 ? $this->t( 'শুভ সন্ধ্যা', 'Good evening' ) : $this->t( 'হ্যালো', 'Hello' );
	}

	private function link( $bn, $en, $path ) {
		return array( 'label' => $this->t( $bn, $en ), 'url' => admin_url( $path ) );
	}

	/* ---------- figures ---------- */

	/** Order count and total per status between two site-time days, for both WooCommerce order storages. */
	private function orders( $from, $to ) {
		global $wpdb;
		$a = get_gmt_from_date( $from . ' 00:00:00' );
		$b = get_gmt_from_date( gmdate( 'Y-m-d', strtotime( $to . ' +1 day' ) ) . ' 00:00:00' );
		if ( \Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled() ) {
			$sql = "SELECT status AS st, COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amt FROM {$wpdb->prefix}wc_orders WHERE type = 'shop_order' AND date_created_gmt >= %s AND date_created_gmt < %s GROUP BY status";
		} else {
			$sql = "SELECT p.post_status AS st, COUNT(*) AS n, COALESCE(SUM(m.meta_value + 0),0) AS amt FROM {$wpdb->posts} p LEFT JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = '_order_total' WHERE p.post_type = 'shop_order' AND p.post_date_gmt >= %s AND p.post_date_gmt < %s GROUP BY p.post_status";
		}
		$out = array();
		foreach ( $wpdb->get_results( $wpdb->prepare( $sql, $a, $b ) ) as $r ) { // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- fixed strings above.
			$st = preg_replace( '/^wc-/', '', $r->st );
			if ( isset( wc_get_order_statuses()[ 'wc-' . $st ] ) ) {
				$out[ $st ] = array( (int) $r->n, (float) $r->amt );
			}
		}
		return $out;
	}

	/** Published products and variations by a condition on WooCommerce's stock lookup table. */
	private function stock_rows( $cond, $limit = 6 ) {
		global $wpdb;
		$from = "FROM {$wpdb->prefix}wc_product_meta_lookup l JOIN {$wpdb->posts} p ON p.ID = l.product_id LEFT JOIN {$wpdb->posts} pp ON pp.ID = p.post_parent AND p.post_type = 'product_variation'
			WHERE p.post_status = 'publish' AND ( p.post_type = 'product' OR ( p.post_type = 'product_variation' AND pp.post_status = 'publish' ) ) AND " . $cond;
		// phpcs:disable WordPress.DB.PreparedSQL -- $cond is built from integers and fixed strings in this class only.
		return array( (int) $wpdb->get_var( "SELECT COUNT(*) $from" ), $wpdb->get_results( $wpdb->prepare( "SELECT p.ID, p.post_title, l.stock_quantity AS qty $from ORDER BY l.stock_quantity, p.post_title LIMIT %d", $limit ) ) );
		// phpcs:enable
	}

	private function out_of_stock() {
		return $this->stock_rows( "p.post_type = 'product' AND l.stock_status = 'outofstock'" );
	}

	private function low_stock() {
		$n = max( 0, (int) get_option( 'woocommerce_notify_low_stock_amount', 2 ) );
		return array( $n, $this->stock_rows( "l.stock_status = 'instock' AND l.stock_quantity IS NOT NULL AND l.stock_quantity <= $n" ) );
	}

	private static function lines( $rows, $total, $more, $f ) {
		$l = array_map( $f, $rows );
		if ( $total > count( $rows ) ) {
			$l[] = sprintf( $more, $total - count( $rows ) );
		}
		return implode( "\n", $l );
	}

	/* ---------- answers ---------- */

	public function welcome( $back ) {
		if ( $this->limited ) {
			$out = $this->out_of_stock();
			return $this->daypart() . ', ' . $this->name() . '! ' . ( $back ? $this->t( 'আবার স্বাগতম। আগের কথাগুলো উপরে আছে।', 'Welcome back. Our earlier chat is above.' ) : $this->t( 'আমি RAR-AI, আপনার নিজের assistant।', 'I am RAR-AI, your own assistant.' ) )
				. "\n" . sprintf( $this->t( 'Product-এর দাম আর stock জিজ্ঞেস করতে পারেন। এখন stock শেষ %d টা product-এর।', 'Ask me about product prices and stock. %d products are out of stock now.' ), $out[0] );
		}
		$day = $this->orders( current_time( 'Y-m-d' ), current_time( 'Y-m-d' ) );
		unset( $day['cancelled'], $day['failed'], $day['checkout-draft'], $day['refunded'] );
		$new  = array_sum( array_column( $day, 0 ) );
		$wait = count( wc_get_orders( array( 'status' => 'processing', 'limit' => 100, 'return' => 'ids', 'type' => 'shop_order' ) ) );
		$out  = $this->out_of_stock();
		return $this->daypart() . ', ' . $this->name() . '! ' . ( $back ? $this->t( 'আবার স্বাগতম। আগের কথাগুলো উপরে আছে, সেখান থেকেই চলুন।', 'Welcome back. Our earlier chat is above, so we can go on from there.' ) : $this->t( 'আমি RAR-AI, আপনার নিজের assistant।', 'I am RAR-AI, your own assistant.' ) )
			. "\n" . sprintf( $this->t( 'আজ নতুন order %d টা। Processing-এ আছে %s টা, stock শেষ %d টা product-এর।', 'New orders today: %d. Processing: %s. Out of stock: %d products.' ), $new, 100 === $wait ? '100+' : $wait, $out[0] );
	}

	private function help() {
		if ( $this->limited ) {
			return $this->t( "আমি এগুলো পারি:\n• কোন product-এর stock শেষ বা কম\n• কোন product-এর দাম আর stock কত", "I can tell you:\n• what is out of stock or running low\n• a product's price and stock" );
		}
		return $this->t( "আমি এগুলো পারি:\n• আজকের বা যেকোনো দিনের order আর বিক্রির হিসাব\n• কোন product-এর stock শেষ বা কম\n• কোন product-এর দাম, stock বা description কেমন\n• description-এর খসড়া, আপনি Approve করলে site-এ যায়\n• order বা product-এর পেজ খুলে দেওয়া", "I can tell you:\n• orders and sales for any day\n• what is out of stock or running low\n• a product's price, stock and description\nI can also draft a product description, saved once you press Approve, and open the orders or products page." );
	}

	/** @return array { t, src?, link?, draft?, go? } */
	public function answer( $raw ) {
		$q    = self::clean( $raw );
		$want = self::tongue( $q );
		if ( $want ) {
			update_user_meta( get_current_user_id(), 'rar_ai_bot_lang', $want );
			$this->bn = 'bn' === $want;
			if ( self::only_tongue( $q ) ) {
				return array( 't' => self::tongue_set( $want ) );
			}
		}
		if ( self::has( $q, '^(approve|অ্যাপ্রুভ|এপ্রুভ|অনুমোদন|ok|okay|হ্যাঁ|yes)( (করো|করুন|কর|দাও|it))?$' ) ) {
			return array( 't' => $this->t( 'সেভ করতে chat-এ খসড়ার নিচের Approve বাটন চাপুন। কথায় বা লিখে Approve হয় না।', 'To save, press Approve under the draft in the chat. Approval by voice or text is not accepted.' ) );
		}
		if ( self::has( $q, 'মুছে|মুছুন|ডিলিট|delete|refund|রিফান্ড|বাতিল কর|cancel (the |this )?order|দাম (বদল|কমা|কমি|বাড়া|বাড়ি|কর)|change (the )?price|(sms|message|মেসেজ|email) (পাঠাও|পাঠান|send)|send (an? )?(sms|message|email)' ) ) {
			return array( 't' => $this->t( 'এটা আমি করি না। দাম বদল, order বাতিল, refund, message পাঠানো আর মোছা আপনাকে নিজে করতে হবে।', 'I do not do that. Price changes, cancellations, refunds, messages and deleting stay with you.' ) );
		}
		if ( $this->limited && self::has( $q, 'অর্ডার|\borders?\b|বিক্রি|\bsales?\b|sold|\bbikri\b|লাভ|profit|cost|কেনা দাম|ক্রেতা|customer|description|ডেসক্রিপশন|ডিসক্রিপশন|বর্ণনা|বিবরণ|খোলো|খুলে|খুলুন|\bopen\b' ) ) {
			return array( 't' => $this->t( 'Order, বিক্রি, লাভ বা ক্রেতার তথ্য আর description-এর কাজ আপনার account-এ খোলা নেই। আমি product-এর দাম আর stock বলতে পারি।', 'Orders, sales, profit, customers and descriptions are not open to your account. I can tell you product prices and stock.' ) );
		}
		if ( self::has( $q, '(description|ডেসক্রিপশন|ডিসক্রিপশন|বর্ণনা|বিবরণ).*(লিখ|লেখ|খসড়া|বানা|দাও|write|draft|likh)|(লিখ|লেখ|খসড়া|write|draft).*(description|ডেসক্রিপশন|বর্ণনা|বিবরণ)' ) ) {
			return $this->draft( $raw, $q );
		}
		if ( self::has( $q, 'খোলো|খুলে|খুলুন|নিয়ে যাও|নিয়ে চলো|\bopen\b|\bgo to\b|\bkholo\b' ) ) {
			$hpos  = \Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled();
			$pages = array(
				array( 'order|অর্ডার', 'Orders', $hpos ? 'admin.php?page=wc-orders' : 'edit.php?post_type=shop_order' ),
				array( 'product|প্রোডাক্ট|প্রডাক্ট|পণ্য', 'Products', 'edit.php?post_type=product' ),
			);
			foreach ( $pages as $p ) {
				if ( self::has( $q, $p[0] ) ) {
					return array( 't' => $this->t( $p[1] . ' পেজ খুলছি।', 'Opening ' . $p[1] . '.' ), 'go' => admin_url( $p[2] ) );
				}
			}
		}
		if ( self::has( $q, 'এই (পেজ|পাতা|page)|এখানে|কোথায় আছি|this page|where am i' ) ) {
			return $this->here();
		}
		if ( self::has( $q, 'আমি কে|আমার নাম|\bwho am i\b|\bmy name\b' ) ) {
			return array( 't' => $this->t( sprintf( 'আপনি %s। আমি শুধু আপনার নিজের chat দেখি, অন্য কারও না।', $this->name() ), sprintf( 'You are %s. I only see your own chat, nobody else\'s.', $this->name() ) ) );
		}
		if ( self::has( $q, '(description|ডেসক্রিপশন|বর্ণনা|বিবরণ).*(নেই|নাই|ছাড়া|খালি|missing)|(without|missing|no) description' ) ) {
			return $this->missing_descriptions();
		}
		$this_one = self::has( $q, '(এই|এটা|এটার|এর|this) ?(product|প্রোডাক্ট|প্রডাক্ট|পণ্য)?' ) && $this->where['product'];
		if ( self::has( $q, 'অর্ডার|\borders?\b|বিক্রি|\bsales?\b|sold today|\bbikri\b' ) ) {
			return $this->order_answer( $q );
		}
		if ( ! $this_one ) {
			$found = $this->find( $q );
			if ( 1 === count( $found ) ) {
				return $this->product( $found[0] );
			}
			if ( $found ) {
				return array( 't' => $this->t( "কোনটার কথা বলছেন?\n", "Which one do you mean?\n" ) . implode( "\n", array_map( static function ( $id ) {
					return '• ' . get_post_field( 'post_title', $id ); // Without the "Protected:" in front.
				}, $found ) ) );
			}
		} else {
			return $this->product( $this->where['product'] );
		}
		if ( self::has( $q, 'স্টক|\bstock\b|শেষ|ফুরি|কমে' ) ) {
			return $this->stock();
		}
		if ( self::has( $q, '^(ধন্যবাদ|থ্যাংক|thanks?|thank you)' ) ) {
			return array( 't' => $this->t( sprintf( 'আপনাকেও ধন্যবাদ, %s। আর কিছু লাগলে বলুন।', $this->name() ), sprintf( 'You are welcome, %s. Anything else?', $this->name() ) ) );
		}
		if ( self::has( $q, '^(hi|hello|hey|হাই|হ্যালো|সালাম|আসসালামু|assalam|salam)' ) ) {
			return array( 't' => $this->daypart() . ', ' . $this->name() . '! ' . $this->t( 'বলুন, কী দেখব?', 'What shall I look at?' ) );
		}
		if ( self::has( $q, 'কী পারো|কি পারো|কী পারেন|সাহায্য|\bhelp\b|what can you do' ) ) {
			return array( 't' => $this->help() );
		}
		return array( 't' => $this->t( "এই প্রশ্নের উত্তর এখনো জানি না। এটা test version, RAR-AI-এর আসল AI এখানে যোগ হয়নি।\n", "I cannot answer that yet. This is the test version, without RAR-AI's own AI model.\n" ) . $this->help() );
	}

	private function here() {
		if ( $this->where['product'] && $this->can_see( $this->where['product'] ) ) {
			return $this->product( $this->where['product'] );
		}
		if ( $this->where['order'] && ! $this->limited ) {
			return $this->one_order( $this->where['order'] );
		}
		$t = '' === $this->where['title'] ? '' : $this->t( sprintf( "আপনি \"%s\" পেজে আছেন।\n", $this->where['title'] ), sprintf( "You are on \"%s\".\n", $this->where['title'] ) );
		$s = self::has( $this->where['title'], 'order' ) && ! $this->limited ? $this->order_answer( '' ) : $this->stock();
		return array( 't' => $t . $s['t'] ) + $s;
	}

	private function stock() {
		list( $no, $out )         = $this->out_of_stock();
		list( $max, list( $nl, $low ) ) = $this->low_stock();
		$more = $this->t( 'আরও %d টা আছে।', 'and %d more.' );
		$t    = $no ? $this->t( "Stock শেষ $no টা product-এর:\n", "$no out of stock:\n" ) . self::lines( $out, $no, $more, static function ( $r ) {
			return '• ' . $r->post_title;
		} ) : $this->t( 'কোনো product-এর stock শেষ হয়নি।', 'Nothing is out of stock.' );
		if ( $nl ) {
			$t .= "\n" . $this->t( "কমে এসেছে ($max টা বা তার কম):\n", "Running low ($max or fewer):\n" ) . self::lines( $low, $nl, $more, static function ( $r ) {
				return '• ' . $r->post_title . ': ' . (int) $r->qty;
			} );
		}
		return array( 't' => $t, 'src' => 'WooCommerce stock' ) + ( $this->limited ? array() : array( 'link' => $this->link( 'Products খুলুন', 'Open Products', 'edit.php?post_type=product' ) ) );
	}

	private function missing_descriptions() {
		global $wpdb;
		$n    = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_type = 'product' AND post_status = 'publish' AND TRIM(post_content) = ''" );
		$rows = $wpdb->get_results( "SELECT ID, post_title FROM {$wpdb->posts} WHERE post_type = 'product' AND post_status = 'publish' AND TRIM(post_content) = '' ORDER BY post_title LIMIT 6" );
		$t    = $n ? $this->t( "$n টা product-এর description নেই:\n", "$n products have no description:\n" ) . self::lines( $rows, $n, $this->t( 'আরও %d টা আছে।', 'and %d more.' ), static function ( $r ) {
			return '• ' . $r->post_title;
		} ) . $this->t( "\nনাম ধরে বলুন, আমি খসড়া করে দেব।", "\nName one and I will draft it." ) : $this->t( 'সব product-এর description আছে।', 'Every product has a description.' );
		return array( 't' => $t, 'src' => 'Products', 'link' => $this->link( 'Products খুলুন', 'Open Products', 'edit.php?post_type=product' ) );
	}

	private function order_answer( $q ) {
		if ( preg_match( '/\b(\d{1,10})\b/', preg_replace( '/\b\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}\b|\b7 (দিন|days?)/u', '', $q ), $m ) ) {
			return $this->one_order( (int) $m[1] );
		}
		$today = current_time( 'Y-m-d' );
		$back  = static function ( $d ) use ( $today ) {
			return gmdate( 'Y-m-d', strtotime( "$today -$d days" ) );
		};
		if ( preg_match( '/\b(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})\b/', $q, $m ) && checkdate( (int) $m[2], (int) $m[1], (int) $m[3] ) ) {
			$from  = sprintf( '%04d-%02d-%02d', $m[3], $m[2], $m[1] );
			$range = array( $from, $from, $m[0], $m[0] );
		} elseif ( self::has( $q, 'গতকাল|\byesterday\b|(^| )কাল(কে|কের)?( |$)' ) ) {
			$range = array( $back( 1 ), $back( 1 ), 'গতকাল', 'yesterday' );
		} elseif ( self::has( $q, 'সপ্তাহ|\bweek\b|7 (দিন|days?)' ) ) {
			$range = array( $back( 6 ), $today, 'গত ৭ দিনে', 'in the last 7 days' );
		} elseif ( self::has( $q, '(গত|আগের) মাস|last month' ) ) {
			$end   = gmdate( 'Y-m-d', strtotime( substr( $today, 0, 7 ) . '-01 -1 day' ) );
			$range = array( substr( $end, 0, 7 ) . '-01', $end, 'গত মাসে', 'last month' );
		} elseif ( self::has( $q, 'মাস|\bmonth\b' ) ) {
			$range = array( substr( $today, 0, 7 ) . '-01', $today, 'এই মাসে', 'this month' );
		} else {
			$range = array( $today, $today, 'আজ', 'today' );
		}
		$link = $this->link( 'Orders খুলুন', 'Open Orders', \Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled() ? 'admin.php?page=wc-orders' : 'edit.php?post_type=shop_order' );
		$src  = 'WooCommerce orders ' . ( $range[0] === $range[1] ? $range[0] : $range[0] . ' – ' . $range[1] );
		$by   = $this->orders( $range[0], $range[1] );
		if ( ! $by ) {
			return array( 't' => $this->t( $range[2] . ' কোনো order নেই।', 'No orders ' . $range[3] . '.' ), 'src' => $src, 'link' => $link );
		}
		$n    = 0;
		$paid = 0;
		$rows = array();
		foreach ( $by as $st => $x ) {
			$n     += $x[0];
			$rows[] = '• ' . wc_get_order_status_name( $st ) . ': ' . $x[0] . ', ' . self::tk( $x[1] );
			if ( in_array( $st, wc_get_is_paid_statuses(), true ) ) {
				$paid += $x[1];
			}
		}
		return array(
			't'    => $this->t( sprintf( "%s মোট order %d টা। Processing আর Completed মিলিয়ে বিক্রি %s।\n", $range[2], $n, self::tk( $paid ) ), sprintf( "%d orders %s. Processing and completed orders come to %s.\n", $n, $range[3], self::tk( $paid ) ) ) . implode( "\n", $rows ),
			'src'  => $src,
			'link' => $link,
		);
	}

	private function one_order( $id ) {
		$o = wc_get_order( $id );
		if ( ! $o || 'shop_order' !== $o->get_type() || ! current_user_can( 'edit_shop_orders' ) ) {
			return array( 't' => $this->t( "$id নম্বরের কোনো order পাইনি।", "I found no order $id." ) );
		}
		$items = array();
		foreach ( $o->get_items() as $i ) {
			$items[] = '• ' . $i->get_name() . ' × ' . $i->get_quantity();
		}
		$date = $o->get_date_created() ? $o->get_date_created()->date_i18n( 'd-m-Y' ) : '';
		return array(
			't'    => sprintf( "Order #%s: %s, %s, %s\n", $o->get_order_number(), wc_get_order_status_name( $o->get_status() ), self::tk( $o->get_total() ), $date ) . implode( "\n", array_slice( $items, 0, 8 ) ),
			'src'  => $this->t( 'ক্রেতার নাম বা phone আমি পড়ি না', 'I do not read the buyer\'s name or phone' ),
			'link' => array( 'label' => $this->t( 'Order খুলুন', 'Open the order' ), 'url' => $o->get_edit_order_url() ),
		);
	}

	/** Products whose name or SKU the question mentions, best match first; several only when they tie. */
	private function find( $q ) {
		global $wpdb;
		$stop = array( 'stock', 'product', 'price', 'description', 'কত', 'আছে', 'নেই', 'the', 'what', 'how', 'many', 'much', 'for', 'write', 'draft', 'এর', 'দাম', 'লিখে', 'দাও', 'কোন', 'কয়টা', 'শেষ', 'products', 'left', 'with', 'and', 'low', 'out', 'nabiad' );
		$stop = array_map( array( __CLASS__, 'nc' ), $stop );
		$tok  = array();
		$tiny = array(); // One or two letters or digits, as in "Perfume B": only used to choose between equal matches.
		foreach ( explode( ' ', $q ) as $w ) {
			$w = preg_replace( '/-?(' . self::nc( 'এর|র|টা|টার|তে' ) . ')$/u', '', $w );
			if ( mb_strlen( $w ) >= 3 && ! in_array( $w, $stop, true ) ) {
				$tok[] = $w;
			} elseif ( preg_match( '/^[a-z0-9]{1,2}$/', $w ) ) {
				$tiny[] = $w;
			}
		}
		$tok = array_slice( array_unique( $tok ), 0, 8 );
		if ( ! $tok ) {
			return array();
		}
		$score = array();
		$args  = array();
		foreach ( $tok as $w ) {
			$score[] = '(p.post_title LIKE %s) + 5 * (l.sku = %s)';
			$args[]  = '%' . $wpdb->esc_like( $w ) . '%';
			$args[]  = $w;
		}
		$sql  = 'SELECT p.ID, ' . implode( ' + ', $score ) . " AS s FROM {$wpdb->posts} p JOIN {$wpdb->prefix}wc_product_meta_lookup l ON l.product_id = p.ID WHERE p.post_type = 'product' AND p.post_status IN (" . ( $this->limited ? "'publish'" : "'publish','draft','private'" ) . ") HAVING s > 0 ORDER BY s DESC, p.post_title LIMIT 50";
		$rows = $wpdb->get_results( $wpdb->prepare( $sql, $args ) ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- placeholders only.
		$need = max( 1, (int) ceil( count( $tok ) / 2 ) );
		$out  = array();
		foreach ( $rows as $r ) {
			if ( (int) $r->s >= $need && (int) $r->s === (int) $rows[0]->s && $this->can_see( $r->ID ) ) {
				$out[] = (int) $r->ID;
			}
		}
		foreach ( count( $out ) > 1 ? $tiny : array() as $w ) {
			$hit = array_filter( $out, static function ( $id ) use ( $w ) {
				return 1 === preg_match( '/(^|[^a-z0-9])' . $w . '([^a-z0-9]|$)/i', get_post( $id )->post_title );
			} );
			$out = $hit ? array_values( $hit ) : $out;
		}
		return array_slice( $out, 0, 6 );
	}

	private function product( $id ) {
		$p = wc_get_product( $id );
		if ( ! $p || ! $this->can_see( $id ) ) {
			return array( 't' => $this->t( 'এই product পাইনি।', 'I could not find that product.' ) );
		}
		if ( $this->limited ) {
			$stock = $p->managing_stock() ? (string) (int) $p->get_stock_quantity() : ( $p->is_in_stock() ? $this->t( 'আছে (সংখ্যা রাখা হয় না)', 'in stock (not counted)' ) : $this->t( 'শেষ', 'out' ) );
			$price = $p->is_type( 'variable' ) ? self::tk( $p->get_variation_price( 'min' ) ) . ' – ' . self::tk( $p->get_variation_price( 'max' ) ) : ( '' === $p->get_price() ? '—' : self::tk( $p->get_price() ) );
			return array( 't' => $p->get_name() . "\n" . $this->t( "দাম: $price\nStock: $stock", "Price: $price\nStock: $stock" ), 'src' => 'WooCommerce product' );
		}
		$stock = $p->managing_stock() ? (string) (int) $p->get_stock_quantity() : ( $p->is_in_stock() ? $this->t( 'আছে (সংখ্যা রাখা হয় না)', 'in stock (not counted)' ) : $this->t( 'শেষ', 'out' ) );
		$desc  = '' === trim( $p->get_description() ) ? $this->t( 'নেই', 'none' ) : $this->t( 'আছে', 'yes' );
		$price = $p->is_type( 'variable' ) ? self::tk( $p->get_variation_price( 'min' ) ) . ' – ' . self::tk( $p->get_variation_price( 'max' ) ) : ( '' === $p->get_price() ? '—' : self::tk( $p->get_price() ) );
		return array(
			't'    => $p->get_name() . "\n" . $this->t( "দাম: $price\nStock: $stock\nDescription: $desc", "Price: $price\nStock: $stock\nDescription: $desc" ) . ( 'publish' === $p->get_status() ? '' : "\nStatus: " . $p->get_status() ),
			'src'  => 'WooCommerce product',
			'link' => array( 'label' => $this->t( 'Product খুলুন', 'Open the product' ), 'url' => get_edit_post_link( $id, 'raw' ) ),
		);
	}

	/** Drafts a description from the product's own facts, or uses the words given after a colon. Nothing is invented. */
	private function draft( $raw, $q ) {
		$parts = preg_split( '/[:：]/u', $raw, 2 );
		$own   = isset( $parts[1] ) ? trim( $parts[1] ) : '';
		$found = $this->find( self::clean( $parts[0] ) );
		$id    = 1 === count( $found ) ? $found[0] : ( $found ? 0 : (int) $this->where['product'] );
		$p     = $id ? wc_get_product( $id ) : null;
		if ( ! $p || ! current_user_can( 'edit_post', $id ) ) {
			return array( 't' => $this->t( 'কোন product-এর description লিখব? পুরো নাম বলুন, অথবা product-টা খুলে বলুন।', 'Which product? Give its full name, or open it first.' ) );
		}
		$text = '' !== $own ? $own : (string) apply_filters( 'rar_ai_bot_description', $this->facts( $p ), $p );
		return array(
			't'     => $this->t( sprintf( "%s-এর description-এর খসড়া:\n\n", $p->get_name() ), sprintf( "Description draft for %s:\n\n", $p->get_name() ) ) . $text . "\n\n" . ( '' === trim( $p->get_description() ) ? '' : $this->t( 'এখনকার description-এর জায়গায় এটা বসবে। ', 'This replaces the current description. ' ) ) . $this->t( 'Approve চাপলে site-এ যাবে।', 'Press Approve to put it on the site.' ) . ( '' !== $own ? '' : $this->t( ' নিজের লেখা দিতে চাইলে লিখুন "description দাও: আপনার লেখা"।', ' To use your own words, write "draft description: your text".' ) ),
			'src'   => $this->t( 'Product-এর তথ্য থেকে', 'From the product data' ),
			'draft' => array( 'product' => $id, 'text' => $text, 'was' => md5( $p->get_description( 'edit' ) ) ),
		);
	}

	private function facts( $p ) {
		$l    = array( $p->get_name() );
		$cats = array_diff( wp_list_pluck( wc_get_product_terms( $p->get_id(), 'product_cat' ), 'name' ), array( 'Uncategorized' ) );
		if ( $cats ) {
			$l[] = 'Category: ' . implode( ', ', $cats );
		}
		if ( '' !== trim( $p->get_short_description() ) ) {
			$l[] = trim( wp_strip_all_tags( $p->get_short_description() ) );
		}
		foreach ( $p->get_attributes() as $a ) {
			if ( is_object( $a ) && $a->get_visible() ) {
				$v   = $a->is_taxonomy() ? wc_get_product_terms( $p->get_id(), $a->get_name(), array( 'fields' => 'names' ) ) : $a->get_options();
				$l[] = wc_attribute_label( $a->get_name() ) . ': ' . implode( ', ', $v );
			}
		}
		if ( $p->get_weight() ) {
			$l[] = 'Weight: ' . wc_format_weight( $p->get_weight() );
		}
		if ( $p->get_sku() ) {
			$l[] = 'SKU: ' . $p->get_sku();
		}
		return implode( "\n", $l );
	}
}
