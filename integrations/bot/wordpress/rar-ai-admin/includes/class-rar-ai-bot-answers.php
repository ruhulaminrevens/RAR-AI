<?php
/**
 * Turns a question into an answer from this shop's own data with rules. Every figure comes from WooCommerce tables.
 * Shoppers' names, phones and addresses are never read into an answer. When the rules find nothing, the staff bot may
 * ask RAR-AI (T164) with facts() for this person's role; nothing else leaves the site.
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

	/** @var RAR_AI_Talk|null */
	private $talk;
	/** @var string[] What this user asked before, oldest first; "and yesterday?" goes on from there. */
	private $before = array();
	/** @var bool "Show all": lists are not cut short. */
	private $wide = false;
	/** @var bool Is a draft waiting for Approve? */
	private $waiting = false;

	/** @var bool The rules found no answer: RAR-AI may be asked (T164). */
	private $missed = false;

	/** @param array $log Earlier messages of this user, as RAR_AI_Bot_Store::recent() gives them. */
	public function __construct( array $where, $limited = false, array $log = array() ) {
		foreach ( $log as $m ) {
			if ( $m['me'] ) {
				$this->before[] = $m['t'];
			} elseif ( 'new' === $m['state'] ) {
				$this->waiting = true;
			}
		}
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
			return $this->daypart() . ', ' . $this->name() . '! ' . ( $back ? $this->t( 'আবার স্বাগতম। আগের কথাগুলো উপরে আছে।', 'Welcome back. Our earlier chat is above.' ) : $this->t( 'আমি আপনার নিজের assistant।', 'I am your own assistant.' ) )
				. "\n" . sprintf( $this->t( 'Product-এর দাম আর stock জিজ্ঞেস করতে পারেন। এখন stock শেষ %d টা product-এর।', 'Ask me about product prices and stock. %d products are out of stock now.' ), $out[0] );
		}
		$day = $this->orders( current_time( 'Y-m-d' ), current_time( 'Y-m-d' ) );
		unset( $day['cancelled'], $day['failed'], $day['checkout-draft'], $day['refunded'] );
		$new  = array_sum( array_column( $day, 0 ) );
		$wait = count( wc_get_orders( array( 'status' => 'processing', 'limit' => 100, 'return' => 'ids', 'type' => 'shop_order' ) ) );
		$out  = $this->out_of_stock();
		return $this->daypart() . ', ' . $this->name() . '! ' . ( $back ? $this->t( 'আবার স্বাগতম। আগের কথাগুলো উপরে আছে, সেখান থেকেই চলুন।', 'Welcome back. Our earlier chat is above, so we can go on from there.' ) : $this->t( 'আমি আপনার নিজের assistant।', 'I am your own assistant.' ) )
			. "\n" . sprintf( $this->t( 'আজ নতুন order %d টা। Processing-এ আছে %s টা, stock শেষ %d টা product-এর।', 'New orders today: %d. Processing: %s. Out of stock: %d products.' ), $new, 100 === $wait ? '100+' : $wait, $out[0] );
	}

	private function help() {
		if ( $this->limited ) {
			return $this->t( "আমি এগুলো পারি:\n• কোন product-এর stock শেষ বা কম\n• কোন product-এর দাম আর stock কত", "I can tell you:\n• what is out of stock or running low\n• a product's price and stock" );
		}
		return $this->t( "আমি এগুলো পারি:\n• আজকের বা যেকোনো দিনের order আর বিক্রির হিসাব, দুই মাসের তুলনা\n• কোন product বেশি বা কম বিক্রি হয়\n• কোন product-এর stock শেষ বা কম\n• কোন product-এর দাম, stock বা description কেমন\n• description-এর খসড়া, আপনি Approve করলে site-এ যায়\n• order বা product-এর পেজ খুলে দেওয়া\n• কাজের নিয়ম: offer, coupon, refund, invoice, courier, stock বদলানো", "I can tell you:\n• orders and sales for any day, and this month against the last\n• what sells most and least\n• how to do things here: offers, coupons, refunds, invoices, courier\n• what is out of stock or running low\n• a product's price, stock and description\nI can also draft a product description, saved once you press Approve, and open the orders or products page." );
	}

	/** "ekon bolen", "আবার বলো": the last question once more. */
	const REDO = '^((এখন|এবার|আবার|তাহলে|now|ok) )*(বলেন|বলুন|বলো|বল|tell me|say it|answer)( (এখন|এবার|আবার|now|again))*$';
	const MORE = '^((আরও?|আরো|সব|সবগুলো|সবটা|পুরো|বাকিগুলো|বাকি|show|all|more|full|details?|বিস্তারিত|একটু|the|me|list|লিস্ট|তালিকা|rest|see)( |$))+((দেখাও|দেখান|বলো|বলুন|বলেন|দাও|দিন|দেন|চাই|দেখি|আছে|please)( |$))*$';

	/** @return array { t, src?, link?, draft?, go? } */
	public function answer( $raw ) {
		$this->talk = $this->talk ? $this->talk : new RAR_AI_Talk( 'staff' );
		if ( self::has( self::clean( $this->talk->norm( $raw ) ), self::REDO ) ) {
			do {
				$raw = (string) array_pop( $this->before );
			} while ( '' !== $raw && self::has( self::clean( $this->talk->norm( $raw ) ), self::REDO ) );
			if ( '' === $raw ) {
				return array( 't' => $this->t( 'কী বলব, একটু লিখে দিন।', 'Tell me what you would like to know.' ) );
			}
		}
		$asked = $this->talk->lead( self::clean( $raw ) );
		$want  = self::tongue( $asked );
		if ( $want ) {
			update_user_meta( get_current_user_id(), 'rar_ai_bot_lang', $want );
			$this->bn = 'bn' === $want;
			if ( self::only_tongue( $asked ) ) {
				return array( 't' => self::tongue_set( $want ) );
			}
		}
		$raw = $this->talk->norm( $raw );
		$q   = $this->talk->lead( self::clean( $raw ) );
		$own = $this->talk->taught( $asked, $q );
		if ( '' !== $own ) {
			return array( 't' => $own );
		}
		$ready = $this->ready( $raw, $asked, $q );
		if ( $ready ) {
			return $ready;
		}
		if ( self::has( $q, '^(approve|অ্যাপ্রুভ|এপ্রুভ|অনুমোদন|ok|okay|হ্যাঁ|yes)( (করো|করুন|কর|দাও|it))?$' ) ) {
			return array( 't' => $this->t( 'সেভ করতে chat-এ খসড়ার নিচের Approve বাটন চাপুন। কথায় বা লিখে Approve হয় না।', 'To save, press Approve under the draft in the chat. Approval by voice or text is not accepted.' ) );
		}
		if ( self::has( $q, 'মুছে|মুছুন|ডিলিট|delete|refund|রিফান্ড|বাতিল কর|cancel (the |this )?order|দাম (বদল|কমা|কমি|বাড়া|বাড়ি|কর)|change (the )?price|(sms|message|মেসেজ|email) (পাঠাও|পাঠান|pathao|send)|send (an? )?(sms|message|email)' ) ) {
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
		$kind = $this->kind( $q );
		if ( ! $kind && $this->before && count( explode( ' ', $q ) ) <= 6 && ( $this->period( $q ) || self::has( $q, self::MORE ) ) ) { // "আর গতকাল?" goes on with the last subject.
			$this->wide = self::has( $q, self::MORE );
			foreach ( array_reverse( $this->before ) as $old ) {
				$old  = self::clean( $this->talk->norm( $old ) );
				$kind = $this->kind( $old );
				if ( $kind ) {
					$q = $this->wide ? $old : $q;
					break;
				}
			}
		}
		if ( $kind && ! ( $this->limited && ! in_array( $kind, array( 'stock', 'count', 'dear', 'cheap' ), true ) ) ) {
			return $this->run( $kind, $q );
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
		if ( self::has( $q, '(কী|কি) (কী |কি )?(করতে )?পার(ো|েন)|সাহায্য|\bhelp\b|what can you do' ) ) {
			return array( 't' => $this->help() );
		}
		$this->missed = true;
		return array( 't' => $this->t( 'এটা এখনো জানি না। এগুলো পারি:' . ( $this->limited ? "\n• কোন product-এর stock শেষ?\n• Product-এর নাম লিখে দাম কত?" : $this->talk->hint( $asked, $q ) ) . "\nসব দেখতে \"সাহায্য\" লিখুন।", 'I cannot answer that yet. Type "help" to see what I can do.' ) );
	}

	/** Sums, the date, how-to answers and small talk; null when the question is about something else. */
	private function ready( $raw, $asked, $q ) {
		$sum = $this->talk->calc( $raw );
		$sum = null === $sum ? $this->talk->clock( $q, $this->bn ) : $sum;
		if ( null !== $sum ) {
			return array( 't' => $sum );
		}
		if ( $this->waiting && self::has( $q, '^(ok|okay|হ্যাঁ|yes|approve)' ) ) {
			return null;
		}
		$e = $this->talk->find( $asked, $q );
		if ( ! $e ) {
			return null;
		}
		if ( '@help' === $e[2] ) {
			return array( 't' => $this->help() );
		}
		$out = array( 't' => $this->talk->say( $e, $this->bn, array( 'n' => $this->name(), 'b' => html_entity_decode( get_bloginfo( 'name' ), ENT_QUOTES, 'UTF-8' ), 'site' => untrailingslashit( home_url() ) ) ) );
		$url = isset( $e[3]['u'] ) ? $e[3]['u'] : '';
		if ( '' !== $url && ! $this->limited ) {
			$out['link'] = '@orders' === $url ? $this->orders_link() : $this->link( 'পেজটা খুলুন', 'Open the page', $url );
		}
		return $out;
	}

	private function orders_link() {
		return $this->link( 'Orders খুলুন', 'Open Orders', \Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled() ? 'admin.php?page=wc-orders' : 'edit.php?post_type=shop_order' );
	}

	/** Which figure a question asks for, or ''. */
	private function kind( $q ) {
		$sell  = self::has( $q, 'বিক্রি|\bsales?\b|\bsell|\bsold\b|\bsellers?\b' );
		$order = self::has( $q, 'অর্ডার|\borders?\b' );
		if ( self::has( $q, '(চেয়ে|তুলনা|\bcompared?\b|\bvs\b|\bthan\b|থেকে).*(বেশি|কম|গত|আগের|\blast|\bmore|\bless|month|week|মাস|সপ্তাহ|গতকাল)|(বেশি|কম) (না|নাকি) (কম|বেশি)' ) && self::has( $q, 'মাস|সপ্তাহ|গতকাল|\bmonth|\bweek|\byesterday' ) && ( $sell || $order ) ) {
			return 'cmp';
		}
		if ( self::has( $q, '(বিক্রি|চলে|\bsell(ing)?\b).*( না( |$)|নি( |$)|নেই)|হয় না.*বিক্রি|সবচেয়ে কম.*বিক্রি|বিক্রি.*সবচেয়ে কম|not sell|unsold|slow (moving|sell)|worst sell|least sold' ) ) {
			return 'slow';
		}
		if ( self::has( $q, '(বেশি|সেরা|জনপ্রিয়|\btop\b|\bbest\b|\bmost\b).*(বিক্রি|চলে|\bsell|\bsold|product|প্রোডাক্ট|পণ্য)|(বিক্রি|চলে).*(বেশি|সেরা)|(জিনিস|product|পণ্য).*(বেশি|ভালো) চলে|best ?sell' ) ) {
			return 'top';
		}
		if ( self::has( $q, 'গড়|\baverage|\baov\b' ) && ( $sell || $order ) ) {
			return 'avg';
		}
		if ( $order && self::has( $q, '(শেষ|সর্বশেষ|নতুন|\blast|\blatest|\brecent|\bnew\b)( \d+)?( ?(টা|টি))? (order|অর্ডার)|(order|অর্ডার) (গুলো |list|তালিকা|লিস্ট)' ) && ! self::has( $q, 'মাস|সপ্তাহ|\bmonth|\bweek' ) ) {
			return 'last';
		}
		if ( $this->status( $q ) && ! $this->period( $q ) && ( $order || self::has( $q, 'processing|on.?hold|pending|পাঠা' ) ) ) {
			return 'status';
		}
		if ( $order || $sell || self::has( $q, 'আয় কত|\brevenue|\bincome' ) ) {
			return 'orders';
		}
		$product = self::has( $q, 'product|প্রোডাক্ট|প্রডাক্ট|পণ্য|জিনিস|আইটেম|\bitems?\b' );
		if ( self::has( $q, 'সবচেয়ে দামি|দামি (কোন|product|প্রো)|(most )?expensive|highest price' ) ) {
			return 'dear';
		}
		if ( self::has( $q, 'সবচেয়ে (সস্তা|কম দাম)|\bcheapest|lowest price' ) ) {
			return 'cheap';
		}
		if ( $product && self::has( $q, 'কয়টা|কতটা|মোট|how many|কতগুলো|total' ) && ! self::has( $q, 'স্টক|\bstock\b|শেষ|ফুরি|description' ) ) {
			return 'count';
		}
		if ( self::has( $q, '(কোন|কী|কি|what|which).*(স্টক|\bstock\b|শেষ|ফুরি|কমে)|(স্টক|\bstock\b) (শেষ|কম|out|low|নেই)|(low|out of) stock' ) && ! $this->where['product'] ) {
			return 'stock';
		}
		if ( $product && self::has( $q, '(সবচেয়ে|সব(ার)? থেকে) (ভালো|বড়)|ভালো (কোনটা|চলে)|সেরা' ) ) {
			return 'top';
		}
		return self::has( $q, '(ক্রেতা|কাস্টমার|\bcustomers?\b|\bbuyers?\b)' ) ? 'buyers' : '';
	}

	private function run( $kind, $q ) {
		switch ( $kind ) {
			case 'cmp':
				return $this->compare( $q );
			case 'top':
			case 'slow':
				return $this->sellers( $q, 'slow' === $kind );
			case 'avg':
			case 'orders':
				return $this->order_answer( $q, 'avg' === $kind );
			case 'last':
				return $this->last_orders( $q );
			case 'status':
				return $this->by_status( $q );
			case 'stock':
				return $this->stock();
			case 'buyers':
				return array( 't' => $this->t( 'ক্রেতার নাম, phone বা ঠিকানা আমি পড়ি না। Order খুললে বা WooCommerce-এর Customers পেজে পাবেন।', 'I do not read buyers\' names, phones or addresses. Open the order or the Customers page in WooCommerce.' ), 'link' => $this->link( 'Customers খুলুন', 'Open Customers', 'admin.php?page=wc-admin&path=/customers' ) );
			case 'count':
				$n = wp_count_posts( 'product' );
				return array( 't' => $this->t( sprintf( 'Site-এ এখন product %d টা', (int) $n->publish ), sprintf( '%d products are on the site', (int) $n->publish ) ) . ( $this->limited ? '' : $this->t( sprintf( ', খসড়া %d টা, private %d টা', (int) $n->draft, (int) $n->private ), sprintf( ', %d drafts, %d private', (int) $n->draft, (int) $n->private ) ) ) . $this->t( '।', '.' ), 'src' => 'WooCommerce products' );
		}
		global $wpdb; // dear, cheap.
		$dir  = 'dear' === $kind ? 'DESC' : 'ASC';
		$rows = $wpdb->get_results( "SELECT p.post_title, l.max_price, l.min_price FROM {$wpdb->prefix}wc_product_meta_lookup l JOIN {$wpdb->posts} p ON p.ID = l.product_id WHERE p.post_type = 'product' AND p.post_status = 'publish' AND l.max_price > 0 ORDER BY l.max_price $dir, p.post_title LIMIT 5" ); // phpcs:ignore WordPress.DB.PreparedSQL -- $dir is one of two fixed words.
		return array( 't' => $this->t( 'dear' === $kind ? "সবচেয়ে দামি:\n" : "সবচেয়ে কম দামের:\n", 'dear' === $kind ? "Highest prices:\n" : "Lowest prices:\n" ) . implode( "\n", array_map( static function ( $r ) {
			return '• ' . $r->post_title . ': ' . self::tk( $r->max_price );
		}, $rows ) ), 'src' => 'WooCommerce products' );
	}

	/** The order status a question names, as [ slug, ... ], or an empty array. */
	private function status( $q ) {
		$all = array_map( static function ( $k ) {
			return preg_replace( '/^wc-/', '', $k );
		}, array_keys( wc_get_order_statuses() ) );
		$say = array(
			'processing|প্রসেসিং|প্রসেস|(পাঠানো|পাঠাই|delivery|ডেলিভারি) ?(হয়|হয়)? ?(নি|নাই|না|নেই|বাকি)|(হয়নি|বাকি).*পাঠা|পাঠানো বাকি|not (sent|shipped)' => array( 'processing', 'confirmed' ),
			'\bhold\b|অন ?হোল্ড|হোল্ড' => array( 'on-hold' ),
			'pending|পেন্ডিং|বাকি|waiting' => array( 'pending', 'on-hold', 'processing' ),
			'complete|কমপ্লিট|সম্পন্ন' => array( 'completed' ),
			'cancel|বাতিল|ক্যানসেল' => array( 'cancelled' ),
			'refund|রিফান্ড' => array( 'refunded' ),
			'\bfailed|ফেইল' => array( 'failed' ),
			'return|রিটার্ন|ফেরত' => array( 'returned' ),
			'shipped|শিপড' => array( 'shipped' ),
			'confirmed|কনফার্ম' => array( 'confirmed' ),
		);
		foreach ( $say as $p => $l ) {
			if ( self::has( $q, $p ) ) {
				return array_values( array_intersect( $l, $all ) );
			}
		}
		return array();
	}

	private function by_status( $q ) {
		$l = array();
		$n = 0;
		foreach ( $this->status( $q ) as $st ) {
			$c   = (int) wc_orders_count( $st );
			$n  += $c;
			$l[] = '• ' . wc_get_order_status_name( $st ) . ': ' . $c;
		}
		return array( 't' => $this->t( "এখন এমন order $n টা:\n", "Such orders now: $n\n" ) . implode( "\n", $l ), 'src' => 'WooCommerce orders', 'link' => $this->orders_link() );
	}

	/** The newest orders by number, status and total; never the buyer. */
	private function last_orders( $q ) {
		$n = preg_match( '/(?:^| )(\d{1,2}) ?(?:টা|টি|order|অর্ডার)/u', $q, $m ) ? max( 1, min( 20, (int) $m[1] ) ) : ( $this->wide ? 20 : 5 );
		$l = array_map( static function ( $o ) {
			return '• #' . $o->get_order_number() . ': ' . wc_get_order_status_name( $o->get_status() ) . ', ' . self::tk( $o->get_total() ) . ( $o->get_date_created() ? ', ' . $o->get_date_created()->date_i18n( 'd-m-Y g:i A' ) : '' );
		}, wc_get_orders( array( 'limit' => $n, 'type' => 'shop_order', 'orderby' => 'date', 'order' => 'DESC', 'status' => array_keys( wc_get_order_statuses() ) ) ) );
		return array( 't' => $l ? $this->t( "শেষের order:\n", "Latest orders:\n" ) . implode( "\n", $l ) : $this->t( 'এখনো কোনো order নেই।', 'No orders yet.' ), 'src' => $this->t( 'ক্রেতার নাম বা phone আমি পড়ি না', 'I do not read the buyer\'s name or phone' ), 'link' => $this->orders_link() );
	}

	/** Orders that count as a sale: not cancelled, failed, refunded, returned or unpaid drafts. */
	private static function sold( array $by ) {
		$out = array( 0, 0.0 );
		foreach ( $by as $st => $x ) {
			if ( in_array( $st, wc_get_is_paid_statuses(), true ) ) {
				$out[0] += $x[0];
				$out[1] += $x[1];
			}
		}
		return $out;
	}

	/** This period against the one before it, up to the same day, so that half a month is not held against a whole one. */
	private function compare( $q ) {
		$t   = current_time( 'Y-m-d' );
		$day = static function ( $n ) use ( $t ) {
			return gmdate( 'Y-m-d', strtotime( "$t -$n days" ) );
		};
		if ( self::has( $q, 'সপ্তাহ|\bweek' ) ) {
			$x = array( $day( 6 ), $t, $day( 13 ), $day( 7 ), 'গত ৭ দিনে', 'তার আগের ৭ দিনে', 'The last 7 days', 'the 7 days before' );
		} elseif ( self::has( $q, 'মাস|\bmonth' ) ) {
			$end = gmdate( 'Y-m-d', strtotime( substr( $t, 0, 7 ) . '-01 -1 day' ) );
			$x   = array( substr( $t, 0, 7 ) . '-01', $t, substr( $end, 0, 7 ) . '-01', min( $end, substr( $end, 0, 8 ) . substr( $t, 8 ) ), 'এই মাসে', 'গত মাসের একই সময়ে', 'This month', 'the same days last month' );
		} else {
			$x = array( $t, $t, $day( 1 ), $day( 1 ), 'আজ', 'গতকাল', 'Today', 'yesterday' );
		}
		$a = self::sold( $this->orders( $x[0], $x[1] ) );
		$b = self::sold( $this->orders( $x[2], $x[3] ) );
		$d = $a[1] - $b[1];
		$p = $b[1] > 0 ? ' (' . round( abs( $d ) / $b[1] * 100 ) . '%)' : '';
		return array(
			't'    => $this->t( sprintf( '%s বিক্রি %s (%d টা order), %s %s (%d টা)। ', $x[4], self::tk( $a[1] ), $a[0], $x[5], self::tk( $b[1] ), $b[0] ), sprintf( '%s: %s (%d orders); %s: %s (%d). ', $x[6], self::tk( $a[1] ), $a[0], $x[7], self::tk( $b[1] ), $b[0] ) ) . ( 0.0 === (float) $d ? $this->t( 'দুটোই সমান।', 'They are equal.' ) : $this->t( 'অর্থাৎ ' . self::tk( abs( $d ) ) . ( $d > 0 ? ' বেশি' : ' কম' ) . $p . '।', 'That is ' . self::tk( abs( $d ) ) . ( $d > 0 ? ' more' : ' less' ) . $p . '.' ) ),
			'src'  => 'WooCommerce orders ' . $x[2] . ' – ' . $x[1] . $this->t( ', Processing আর Completed', ', processing and completed' ),
			'link' => $this->orders_link(),
		);
	}

	/** Products by pieces sold in the period (30 days unless another is asked for), or those with stock that did not sell. */
	private function sellers( $q, $slow ) {
		global $wpdb;
		$t    = current_time( 'Y-m-d' );
		$w    = $this->period( $q );
		$w    = $w ? $w : array( gmdate( 'Y-m-d', strtotime( "$t -29 days" ) ), $t, 'গত ৩০ দিনে', 'in the last 30 days' );
		$a    = get_gmt_from_date( $w[0] . ' 00:00:00' );
		$b    = get_gmt_from_date( gmdate( 'Y-m-d', strtotime( $w[1] . ' +1 day' ) ) . ' 00:00:00' );
		$hpos = \Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled();
		$not  = $hpos ? 'o.status' : 'o.post_status';
		$from = $hpos ? "{$wpdb->prefix}wc_orders o ON o.id = i.order_id AND o.type = 'shop_order' AND o.date_created_gmt >= %s AND o.date_created_gmt < %s" : "{$wpdb->posts} o ON o.ID = i.order_id AND o.post_type = 'shop_order' AND o.post_date_gmt >= %s AND o.post_date_gmt < %s";
		// phpcs:disable WordPress.DB.PreparedSQL -- table names and fixed strings; the days are placeholders.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT p.ID, p.post_title, SUM(n.meta_value + 0) AS qty FROM {$wpdb->prefix}woocommerce_order_items i JOIN $from JOIN {$wpdb->prefix}woocommerce_order_itemmeta x ON x.order_item_id = i.order_item_id AND x.meta_key = '_product_id' JOIN {$wpdb->prefix}woocommerce_order_itemmeta n ON n.order_item_id = i.order_item_id AND n.meta_key = '_qty' JOIN {$wpdb->posts} p ON p.ID = x.meta_value WHERE i.order_item_type = 'line_item' AND $not NOT IN ('wc-cancelled','wc-failed','wc-refunded','wc-returned','wc-pending','wc-checkout-draft','trash','auto-draft') GROUP BY p.ID, p.post_title ORDER BY qty DESC, p.post_title", $a, $b ) );
		$out  = array( 'src' => 'WooCommerce orders ' . $w[0] . ' – ' . $w[1] );
		if ( ! $slow ) {
			$l = array_map( static function ( $r ) {
				return '• ' . $r->post_title . ': ' . (int) $r->qty;
			}, array_slice( $rows, 0, $this->wide ? 30 : 5 ) );
			return array( 't' => $l ? $this->t( $w[2] . " বেশি বিক্রি হওয়া product (পিস):\n", 'Best sellers ' . $w[3] . " (pieces):\n" ) . implode( "\n", $l ) : $this->t( $w[2] . ' কোনো product বিক্রি হয়নি।', 'Nothing was sold ' . $w[3] . '.' ) ) + $out;
		}
		$ids  = implode( ',', array_merge( array( 0 ), array_map( 'intval', wp_list_pluck( $rows, 'ID' ) ) ) );
		$cond = "p.post_type = 'product' AND l.stock_status = 'instock' AND p.ID NOT IN ($ids)";
		// phpcs:enable
		list( $n, $l ) = $this->stock_rows( $cond, $this->wide ? 40 : 6 );
		return array( 't' => $n ? $this->t( $w[2] . " stock থাকলেও একটাও বিক্রি হয়নি $n টা product:\n", "$n products in stock did not sell " . $w[3] . ":\n" ) . self::lines( $l, $n, $this->t( 'আরও %d টা আছে।', 'and %d more.' ), static function ( $r ) {
			return '• ' . $r->post_title;
		} ) : $this->t( $w[2] . ' stock-এ থাকা সব product কিছু না কিছু বিক্রি হয়েছে।', 'Every product in stock sold something ' . $w[3] . '.' ) ) + $out;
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

	/** @return array|null [ from, to, name in Bangla, name in English ] of the days a question names. */
	private function period( $q ) {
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
		} elseif ( self::has( $q, 'আজ|\btoday\b' ) ) {
			$range = array( $today, $today, 'আজ', 'today' );
		} else {
			$range = null;
		}
		return $range;
	}

	private function order_answer( $q, $average = false ) {
		if ( ! $average && preg_match( '/\b(\d{1,10})\b/', preg_replace( '/\b\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}\b|\b7 (দিন|days?)/u', '', $q ), $m ) ) {
			return $this->one_order( (int) $m[1] );
		}
		$range = $this->period( $q );
		$today = current_time( 'Y-m-d' );
		if ( ! $range ) {
			$range = $average ? array( gmdate( 'Y-m-d', strtotime( "$today -29 days" ) ), $today, 'গত ৩০ দিনে', 'in the last 30 days' ) : array( $today, $today, 'আজ', 'today' );
		}
		$link = $this->orders_link();
		$src  = 'WooCommerce orders ' . ( $range[0] === $range[1] ? $range[0] : $range[0] . ' – ' . $range[1] );
		$by   = $this->orders( $range[0], $range[1] );
		if ( ! $by ) {
			return array( 't' => $this->t( $range[2] . ' কোনো order নেই।', 'No orders ' . $range[3] . '.' ), 'src' => $src, 'link' => $link );
		}
		if ( $average ) {
			list( $n, $sum ) = self::sold( $by );
			return array( 't' => $n ? $this->t( sprintf( '%s গড়ে একটা order %s (%d টা order, মোট %s)।', $range[2], self::tk( $sum / $n ), $n, self::tk( $sum ) ), sprintf( 'The average order %s is %s (%d orders, %s).', $range[3], self::tk( $sum / $n ), $n, self::tk( $sum ) ) ) : $this->t( $range[2] . ' গড় হিসাব করার মতো order নেই।', 'No orders to average ' . $range[3] . '.' ), 'src' => $src, 'link' => $link );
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

	/** Did the last answer() find nothing? Then the staff bot may ask RAR-AI. */
	public function missed() {
		return $this->missed;
	}

	/** admin (can manage the site), staff, for RAR-AI's tone; what it may see is decided here, in parent_facts(). */
	public function role() {
		return ! $this->limited && current_user_can( 'manage_options' ) ? 'admin' : 'staff';
	}

	/**
	 * What RAR-AI may know for this question (T164), only what this person may see in the bot already: products
	 * that match (price, stock, status), stock that is out or low, and for shop staff the order counts and totals of
	 * today and the last 7 days by status. Never a shopper's name, phone, address or email, and never an order's lines.
	 *
	 * @return array[] [ id?: int, text ].
	 */
	public function parent_facts( $raw ) {
		$this->talk = $this->talk ? $this->talk : new RAR_AI_Talk( 'staff' );
		$q    = $this->talk->lead( self::clean( $this->talk->norm( $raw ) ) );
		$ids  = $this->find( $q );
		if ( $this->where['product'] && $this->can_see( $this->where['product'] ) ) {
			array_unshift( $ids, (int) $this->where['product'] );
		}
		$out = array();
		foreach ( array_slice( array_values( array_unique( $ids ) ), 0, 8 ) as $id ) {
			$p = wc_get_product( $id );
			if ( ! $p ) {
				continue;
			}
			$stock = $p->managing_stock() ? 'stock ' . (int) $p->get_stock_quantity() : ( $p->is_in_stock() ? 'in stock (not counted)' : 'out of stock' );
			$price = $p->is_type( 'variable' ) ? self::tk( $p->get_variation_price( 'min' ) ) . ' – ' . self::tk( $p->get_variation_price( 'max' ) ) : ( '' === $p->get_price() ? 'no price' : self::tk( $p->get_price() ) );
			$cats  = implode( ', ', array_diff( wp_list_pluck( wc_get_product_terms( $id, 'product_cat' ), 'name' ), array( 'Uncategorized' ) ) );
			$line  = $p->get_name() . ' | ' . $price . ' | ' . $stock . ( '' !== $cats ? ' | ' . $cats : '' ) . ( $this->limited || 'publish' === $p->get_status() ? '' : ' | status ' . $p->get_status() );
			$out[] = array( 'id' => (int) $id, 'text' => str_replace( "\u{00A0}", ' ', mb_substr( $line, 0, 380 ) ) );
		}
		$names = static function ( $rows ) {
			return implode( ', ', array_map( static function ( $r ) {
				return get_post_field( 'post_title', $r->ID ) . ( null === $r->qty ? '' : ' (' . (int) $r->qty . ')' );
			}, $rows ) );
		};
		list( $no, $none ) = $this->out_of_stock();
		$out[] = array( 'text' => mb_substr( "Out of stock now: $no products" . ( $none ? ': ' . $names( $none ) : '' ), 0, 380 ) );
		list( $max, list( $nl, $low ) ) = $this->low_stock();
		$out[] = array( 'text' => mb_substr( "Running low ($max or fewer): $nl products" . ( $low ? ': ' . $names( $low ) : '' ), 0, 380 ) );
		if ( ! $this->limited ) {
			$today = current_time( 'Y-m-d' );
			foreach ( array( array( 'today', $today ), array( 'the last 7 days', gmdate( 'Y-m-d', strtotime( $today . ' -6 days' ) ) ) ) as $span ) {
				$by    = $this->orders( $span[1], $today );
				$n     = array_sum( array_column( $by, 0 ) );
				$amt   = array_sum( array_column( $by, 1 ) );
				$parts = array();
				foreach ( $by as $st => $v ) {
					$parts[] = $st . ' ' . $v[0];
				}
				$out[] = array( 'text' => str_replace( "\u{00A0}", ' ', "Orders {$span[0]} (from $span[1]): $n, total " . self::tk( $amt ) . ( $parts ? ' (' . implode( ', ', $parts ) . ')' : '' ) ) );
			}
		}
		$out[] = array( 'text' => 'The bot only drafts: a change is saved after the person presses Approve under the draft. It does not change prices, cancel orders, refund, send messages or delete.' );
		return $out;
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
