<?php
/**
 * Answers a visitor's question from what the shop already shows in public: published products, prices, offers, delivery and payment methods.
 * Rules only: no AI model is called. Orders, customers, stock counts, costs and sales figures are never read here.
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Shop_Answers {

	const MAX = 4; // Products shown in one answer.

	/** @var int Product page the visitor is on, or 0. */
	private $here;
	/** @var int[] Products in the last answer, in the order shown. */
	private $seen;
	/** @var bool Answer in Bangla? */
	private $bn = true;
	/** @var RAR_AI_Talk */
	private $talk;
	/** @var string The search before this question, as about() wrote it. */
	private $last;
	/** @var int[] Products already shown in this chat; left out when more is asked for. */
	private $shown;
	/** @var bool Is this question asking for more of the same? */
	private $more = false;
	/** @var string The search this answer made, for the next question. */
	private $about = '';

	/** From the shop's own contact page (read 2026-12-24). Change them with the rar_ai_shop_facts filter. */
	const FACTS = array(
		'phone' => '01788-609529',
		'mail'  => 'nabiadoffice@gmail.com',
		'addr'  => 'Golden Super Market (3rd Floor), 19/25 Begum Bazar, Dhaka-1211',
		'hours' => array( 'শনি থেকে বৃহস্পতিবার সকাল 10টা থেকে রাত 8টা, শুক্রবার বন্ধ', 'Saturday to Thursday 10 am to 8 pm, closed on Friday' ),
	);

	/** @var string[] Kinds of scent asked for before this question ("fresh", "long"). */
	private $last_feels = array();
	/** @var string[] Markers of the answer before: "cart" when it asked whether to put the first product in the cart. */
	private $last_flags = array();

	public function __construct( $here, array $seen, $lang = 'bn', $last = '', array $shown = array() ) {
		$this->talk  = new RAR_AI_Talk( 'shop' );
		list( $last, $this->last_feels, $this->last_flags ) = RAR_AI_Shop_Sense::unpack( $last );
		$this->last  = RAR_AI_Bot_Answers::clean( $last );
		$this->shown = array_filter( array_map( 'intval', array_slice( $shown, 0, 60 ) ) );
		$this->bn   = 'en' !== $lang;
		$this->here = $this->visible( $here ) ? (int) $here : 0;
		$this->seen = array_values( array_filter( array_map( 'intval', array_slice( $seen, 0, self::MAX ) ), array( $this, 'visible' ) ) );
	}

	/** The language the last answer was in; the browser sends it back with the next question. */
	public function lang() {
		return $this->bn ? 'bn' : 'en';
	}

	private function t( $bn, $en ) {
		return $this->bn ? $bn : $en;
	}

	private static function has( $q, $pattern ) {
		return RAR_AI_Bot_Answers::has( $q, $pattern );
	}

	/** Only what any visitor could open: published, no password, not hidden from the catalogue. */
	private function visible( $id ) {
		$p = $id ? wc_get_product( $id ) : null;
		return $p && ! $p->is_type( 'variation' ) && 'publish' === $p->get_status() && 'hidden' !== $p->get_catalog_visibility() && ! post_password_required( $id );
	}

	/* ---------- product cards ---------- */

	private static function plain( $html ) {
		return trim( html_entity_decode( wp_strip_all_tags( $html ), ENT_QUOTES, 'UTF-8' ) );
	}

	private function card( $id ) {
		$p    = wc_get_product( $id );
		$was  = '';
		$cost = '';
		if ( '' !== $p->get_price_html() ) { // A shop can hide prices from guests; then this is empty.
			if ( $p->is_type( 'variable' ) ) {
				$lo   = $p->get_variation_price( 'min', true );
				$hi   = $p->get_variation_price( 'max', true );
				$cost = self::tk( $lo ) . ( $hi > $lo ? ' – ' . self::tk( $hi ) : '' );
			} elseif ( '' !== $p->get_price() ) {
				$cost = self::tk( wc_get_price_to_display( $p ) );
				if ( $p->is_on_sale() && (float) $p->get_regular_price() > (float) $p->get_price() ) {
					$was = self::tk( wc_get_price_to_display( $p, array( 'price' => $p->get_regular_price() ) ) );
				}
			}
		}
		$in = $p->is_in_stock();
		return array(
			'id'    => (int) $id,
			'name'  => self::plain( $p->get_name() ),
			'price' => $cost,
			'was'   => $was,
			'stock' => $in ? $this->t( 'Stock-এ আছে', 'In stock' ) : $this->t( 'এখন stock-এ নেই', 'Out of stock' ),
			'img'   => (string) wp_get_attachment_image_url( $p->get_image_id(), 'woocommerce_thumbnail' ),
			'url'   => get_permalink( $id ),
			'add'   => $in && $p->is_type( 'simple' ) && $p->is_purchasable(),
			'pick'  => $in && $p->is_type( 'variable' ),
		);
	}

	private static function tk( $n ) {
		return RAR_AI_Bot_Answers::tk( $n );
	}

	private function show( $text, array $ids, array $links = array() ) {
		return array( 't' => $text, 'cards' => array_map( array( $this, 'card' ), array_slice( $ids, 0, self::MAX ) ), 'links' => $links );
	}

	private function page( $bn, $en, $url ) {
		return array( 'label' => $this->t( $bn, $en ), 'url' => $url );
	}

	/* ---------- search ---------- */

	/**
	 * Words shoppers write in Bangla (or loose English) for what nabiad.com lists in English.
	 * Built from the shop's public categories on 2026-12-23: Perfume (Dorall Collection, Jean Paul Dupont,
	 * Jaguar, Creation Lamis), Body Spray, Food. Longer phrases come first so they win. Extend with the filter.
	 */
	private static function words() {
		$w = array(
			// Kinds of product.
			'বডি স্প্রে' => 'body spray', 'বডিস্প্রে' => 'body spray', 'বডি স্প্রেয়' => 'body spray', 'বডি স্প্রেয়ার' => 'body spray', 'স্প্রে' => 'spray', 'bodyspray' => 'body spray',
			'পারফিউম' => 'perfume', 'পারফিউমের' => 'perfume', 'পারফিউমস' => 'perfume', 'পার্ফিউম' => 'perfume', 'পারফুম' => 'perfume', 'perfum' => 'perfume', 'parfum' => 'perfume',
			'সেন্ট' => 'perfume', 'sent' => 'perfume', 'সুগন্ধি' => 'perfume', 'ফ্রেগরেন্স' => 'perfume', 'fragrance' => 'perfume', 'সুবাস' => 'perfume',
			'ইডিটি' => 'edt', 'ইডিপি' => 'edp', 'ইউ ডি টয়লেট' => 'eau de toilette', 'ও দে টয়লেট' => 'eau de toilette',
			'খাবার' => 'food', 'খাদ্য' => 'food', 'চকলেট' => 'candy', 'ক্যান্ডি' => 'candy', 'চকোলেট' => 'candy', 'লজেন্স' => 'candy', 'মার্শম্যালো' => 'marshmallow', 'মার্শমেলো' => 'marshmallow',
			'ওটস' => 'oats', 'ওট' => 'oats', 'খেজুর' => 'dates', 'বাদাম' => 'nuts', 'নাটস' => 'nuts', 'দুবাই' => 'dubai', 'দুবাইয়ের' => 'dubai',
			'গিফট' => 'gift', 'উপহার' => 'gift', 'বক্স' => 'box', 'সেট' => 'set', 'আতর' => 'attar', 'ডিওডোরেন্ট' => 'deodorant', 'রোল অন' => 'roll on',
			// Brands sold on nabiad.com.
			'জাগুয়ার' => 'jaguar', 'জাগুয়ারের' => 'jaguar', 'জ্যাগুয়ার' => 'jaguar',
			'ডোরাল কালেকশন' => 'dorall collection', 'ডোরাল' => 'dorall', 'ডরাল' => 'dorall', 'ডোরেল' => 'dorall', 'doral' => 'dorall',
			'জাঁ পল ডুপন্ট' => 'jean paul dupont', 'জিন পল ডুপন্ট' => 'jean paul dupont', 'জ্যাঁ পল' => 'jean paul', 'জিন পল' => 'jean paul', 'ডুপন্ট' => 'dupont', 'জেপিডি' => 'jpd',
			'ক্রিয়েশন লামিস' => 'creation lamis', 'লামিস' => 'lamis',
			'স্ক্রিপচার' => 'scripture', 'কিউবান' => 'cuban', 'ক্লাসিক' => 'classic', 'কানেক্ট' => 'connect', 'উমো' => 'uomo',
			// Colours in product names.
			'কালো' => 'black', 'ব্ল্যাক' => 'black', 'লাল' => 'red', 'সবুজ' => 'green', 'নীল' => 'blue', 'ব্লু' => 'blue',
			// Who it is for (handled as a filter, see gender()).
			'ছেলেদের' => 'men', 'পুরুষদের' => 'men', 'পুরুষের' => 'men', 'জেন্টস' => 'men', 'বয়দের' => 'men', 'স্বামীর' => 'men', 'gents' => 'men', 'husband' => 'men', 'boyfriend' => 'men', 'স্বামী' => 'men', 'ভাইয়ের' => 'men', 'বাবা' => 'men', 'আব্বু' => 'men', 'wife' => 'women', 'girlfriend' => 'women', 'বউ' => 'women', 'স্ত্রী' => 'women', 'বোন' => 'women', 'মায়ের' => 'women', 'আম্মু' => 'women', 'বান্ধবী' => 'women',
			'মেয়েদের' => 'women', 'মহিলাদের' => 'women', 'নারীদের' => 'women', 'লেডিস' => 'women', 'বউয়ের' => 'women', 'স্ত্রীর' => 'women', 'ladies' => 'women', 'lady' => 'women',
			'ইউনিসেক্স' => 'unisex', 'সবার' => 'unisex',
		);
		return (array) apply_filters( 'rar_ai_shop_words', $w );
	}

	/** Words in product names that say who a product is for. */
	const FOR_MEN   = 'men|man|male|homme|uomo|him|gents';
	const FOR_WOMEN = 'women|woman|female|femme|ladies|lady|her|donna';

	/** @return string '', 'men' or 'women', and the words without it. */
	private static function gender( array $tok ) {
		$g   = '';
		$out = array();
		foreach ( $tok as $w ) {
			if ( preg_match( '/^(' . self::FOR_MEN . ')$/', $w ) ) {
				$g = 'women' === $g ? '' : 'men';
			} elseif ( preg_match( '/^(' . self::FOR_WOMEN . ')$/', $w ) ) {
				$g = 'men' === $g ? '' : 'women';
			} else {
				$out[] = $w;
			}
		}
		return array( $g, $out );
	}

	/** 1 = made for $g, 0 = for anyone or not said, -1 = for the other one. Looks at whole words in the name and tags. */
	private static function fits( $id, $g ) {
		$text  = mb_strtolower( get_the_title( $id ) . ' ' . implode( ' ', wp_get_post_terms( $id, 'product_tag', array( 'fields' => 'names' ) ) ), 'UTF-8' );
		$men   = preg_match( '/\b(' . self::FOR_MEN . ')\b/u', $text );
		$women = preg_match( '/\b(' . self::FOR_WOMEN . ')\b/u', $text );
		if ( preg_match( '/\bunisex\b/u', $text ) || ( $men && $women ) || ( ! $men && ! $women ) ) {
			return 0;
		}
		return ( 'men' === $g ) === (bool) $men ? 1 : -1;
	}

	private function tokens( $q ) {
		$w = self::words();
		uksort( $w, static function ( $a, $b ) {
			return mb_strlen( $b ) - mb_strlen( $a ); // Longest first, so "বডি স্প্রে" wins over "স্প্রে".
		} );
		foreach ( $w as $bn => $en ) {
			// Whole words only, with the usual Bangla endings ("পারফিউমটা", "জাগুয়ারের"), so "সেট" does not change "সেটা".
			$q = preg_replace( '/(?<![\p{L}\p{M}])' . preg_quote( mb_strtolower( RAR_AI_Bot_Answers::nc( $bn ), 'UTF-8' ), '/' ) . '(?:' . RAR_AI_Bot_Answers::nc( 'গুলোর|গুলো|টার|টা|টি|এর|ের|র|য়|তে|ে' ) . ')?(?![\p{L}\p{M}])/u', " $en ", $q );
		}
		$stop = 'কোনটায় কোনটার কোনগুলো কোনগুলোতে কিসে চলছে চলে আমি আমার আমাকে আপনি আপনার আপনাদের একটা একটি কিছু কোন কোনো কোনটা কী কি কত কেমন আছে আছেন নেই নাই হবে এর এই এটা এটার ওটা সেটা দাম টাকা টাকার মধ্যে নিচে কম বেশি থেকে দেখান দেখাও দেখি দিন দাও চাই লাগবে কিনতে কিনব কিনবো ভালো ভাল সেরা নতুন সস্তা জন্য প্রোডাক্ট প্রডাক্ট পণ্য জিনিস স্টক অফার ছাড় আর ও না হলে করে দিয়ে নিতে পারি বলুন হাই হ্যালো ভাই ভাইয়া আপু জনপ্রিয় একটু সব ভিতরে মতো রকম আরও আরো অন্য কার্ট কার্টে যোগ করুন করো'
			. ' the and for with what which how much many have has are you your some any show need want buy price stock product products item items under below above over between than less more taka tk bdt best new cheap good popular offer offers sale discount please this that one can get find looking from about nabiad cart add there similar other is are on do we me my it at so or an a i to in of by all any no yes ok please would could will'
			. ' দেব দিব দেওয়া যায় যাবে পাব পাওয়া নিব নেব নিবেন আনেন রাখেন পরব পরবো কার কাকে জন্যে দরকার আছি নাকি তো হয় হয়েছে সবচেয়ে সবচাইতে বিক্রি মোটামুটি রাখুন দেখাবেন দেখতে দেখব দেখবো এখন আজ প্লিজ বাজেট দামে দামের দামি টা টি এক দুই তিন কেমন ভিতর বা সাথে নিয়ে হতে পারে মানুষ';
		$stop = explode( ' ', RAR_AI_Bot_Answers::nc( $stop ) );
		$out  = array();
		foreach ( explode( ' ', $q ) as $w ) {
			$w = preg_replace( '/-?(' . RAR_AI_Bot_Answers::nc( 'গুলোর|গুলো|এর|টার|টা|টি' ) . ')$/u', '', $w );
			if ( mb_strlen( $w ) >= 2 && ! in_array( $w, $stop, true ) && ! preg_match( '/^\d{1,2}$/', $w ) ) {
				if ( mb_strlen( $w ) >= 5 && preg_match( '/^[\x{0980}-\x{09FF}]+$/u', $w ) ) { // "জাগুয়র": one letter off a word in the list.
					foreach ( self::words() as $bn => $en ) {
						if ( mb_strlen( $bn ) >= 5 && RAR_AI_Talk::near( $w, RAR_AI_Bot_Answers::nc( $bn ) ) ) {
							$w = $en;
							break;
						}
					}
				}
				array_push( $out, ...explode( ' ', $w ) );
			}
		}
		return array_slice( array_values( array_unique( $out ) ), 0, 6 );
	}

	/** @return array [ min, max, the question without the amounts ]; null where there is no limit. */
	private static function budget( $q ) {
		$q   = preg_replace( '/(?<=\d),(?=\d)/', '', $q );
		$tk  = '(?: ?(?:টাকা(?:র|য়)?|taka|tk|bdt|৳))?';
		$nc  = array( 'RAR_AI_Bot_Answers', 'nc' );
		$try = array(
			array( "(\\d{2,6})$tk ?(?:থেকে|to|-|and|আর) ?(\\d{2,6})$tk(?: ?(?:-?এর )?(?:মধ্যে|ভিতরে))?", 1, 2 ),
			array( "(?:under|below|less than|within|max) ?(?:tk |bdt )?(\\d{2,6})$tk", 0, 1 ),
			array( "(\\d{2,6})$tk ?(?:-?এর )?(?:মধ্যে|ভিতরে|নিচে|নীচে|কমে|কম|পর্যন্ত|er moddhe|budget|বাজেট)", 0, 1 ),
			array( "(?:budget|বাজেট) ?(\\d{2,6})$tk", 0, 1 ),
			array( "(?:over|above|more than) ?(\\d{2,6})$tk", 1, 0 ),
			array( "(\\d{2,6})$tk ?(?:-?এর )?(?:উপরে|ওপরে|বেশি)", 1, 0 ),
		);
		foreach ( $try as $x ) {
			if ( preg_match( '/(?<![\p{L}\p{M}\d])' . $nc( $x[0] ) . '(?![\p{L}\p{M}\d])/iu', $q, $m ) ) {
				$lo = $x[1] ? (float) $m[ $x[1] ] : null;
				$hi = $x[2] ? (float) $m[ $x[2] ] : null;
				return array( null !== $lo && null !== $hi ? min( $lo, $hi ) : $lo, null !== $lo && null !== $hi ? max( $lo, $hi ) : $hi, str_replace( $m[0], ' ', $q ) );
			}
		}
		return array( null, null, $q );
	}

	/**
	 * Visible products that match the most words (name, SKU, category, tag), those in stock first.
	 *
	 * @param string[] $tok   Words; none means any product.
	 * @param string   $order popular | cheap | dear | new.
	 */
	private function search( array $tok, $min, $max, $order = 'popular', $sale = false ) {
		global $wpdb;
		list( $g, $tok ) = self::gender( $tok );
		$score = array( '0' );
		$args  = array();
		foreach ( $tok as $w ) {
			$like    = '%' . $wpdb->esc_like( $w ) . '%';
			$score[] = "2 * (p.post_title LIKE %s OR l.sku = %s) + EXISTS( SELECT 1 FROM {$wpdb->term_relationships} r JOIN {$wpdb->term_taxonomy} x ON x.term_taxonomy_id = r.term_taxonomy_id AND x.taxonomy IN ('product_cat','product_tag') JOIN {$wpdb->terms} t ON t.term_id = x.term_id WHERE r.object_id = p.ID AND t.name LIKE %s )";
			array_push( $args, $like, $w, $like );
			if ( 'perfume' === $w ) { // Many perfumes are only called "EDT" or "EDP" in their name.
				$score[] = "2 * (p.post_title NOT LIKE '%%perfume%%' AND (p.post_title LIKE '%% edt%%' OR p.post_title LIKE '%% edp%%' OR p.post_title LIKE '%%eau de %%'))";
			}
		}
		$ids    = wc_get_product_visibility_term_ids();
		$where  = "p.post_type = 'product' AND p.post_status = 'publish' AND p.post_password = '' AND NOT EXISTS( SELECT 1 FROM {$wpdb->term_relationships} h WHERE h.object_id = p.ID AND h.term_taxonomy_id = %d )";
		$args[] = (int) $ids['exclude-from-search'];
		if ( null !== $min ) {
			$where .= ' AND l.max_price >= %f';
			$args[] = $min;
		}
		if ( null !== $max ) {
			$where .= ' AND l.min_price > 0 AND l.min_price <= %f';
			$args[] = $max;
		}
		if ( $sale ) {
			$on     = array_map( 'intval', wc_get_product_ids_on_sale() );
			$where .= ' AND p.ID IN (' . implode( ',', $on ? $on : array( 0 ) ) . ')';
		}
		if ( $this->more && $this->shown ) {
			$where .= ' AND p.ID NOT IN (' . implode( ',', $this->shown ) . ')';
		}
		if ( 'yes' === get_option( 'woocommerce_hide_out_of_stock_items' ) ) {
			$where .= " AND l.stock_status <> 'outofstock'";
		}
		$by  = array( 'cheap' => 'l.min_price', 'dear' => 'l.max_price DESC', 'new' => 'p.post_date DESC', 'popular' => 'l.total_sales DESC' );
		$sql = 'SELECT p.ID, ' . implode( ' + ', $score ) . " AS s FROM {$wpdb->posts} p JOIN {$wpdb->prefix}wc_product_meta_lookup l ON l.product_id = p.ID WHERE $where " . ( $tok ? 'HAVING s > 0 ' : '' ) . "ORDER BY s DESC, (l.stock_status = 'outofstock'), {$by[$order]}, p.ID LIMIT " . ( $g ? 60 : 12 );
		$rows = $wpdb->get_results( $wpdb->prepare( $sql, $args ) ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- fixed strings and integers; words and amounts are placeholders.
		$out  = array();
		foreach ( $rows as $r ) {
			// Only the best matches; with men's or women's asked, every match, because "For Men" often stands in place of the word asked for.
			if ( ( $g || (int) $r->s === (int) $rows[0]->s ) && $this->visible( $r->ID ) ) {
				$out[] = (int) $r->ID;
			}
		}
		if ( $g ) { // "ছেলেদের perfume": made for men first, then for anyone; never the women's ones.
			$made = array();
			$any  = array();
			foreach ( $out as $id ) {
				$f = self::fits( $id, $g );
				if ( 1 === $f ) {
					$made[] = $id;
				} elseif ( 0 === $f ) {
					$any[] = $id;
				}
			}
			$out = array_merge( $made, $any );
		}
		return array_slice( $out, 0, 12 );
	}

	/** The product a question such as "this one" or "the second" is about. */
	private function meant( $q ) {
		foreach ( array( '^1( |$)|প্রথম|\bfirst\b|\b1 (no|নম্বর|নাম্বার)', 'দ্বিতীয়|\bsecond\b|\b2 (no|নম্বর|নাম্বার)', 'তৃতীয়|\bthird\b|\b3 (no|নম্বর|নাম্বার)', 'চতুর্থ|\bfourth\b|\b4 (no|নম্বর|নাম্বার)' ) as $i => $p ) {
			if ( isset( $this->seen[ $i ] ) && self::has( $q, $p ) ) {
				return $this->seen[ $i ];
			}
		}
		return 1 === count( $this->seen ) ? $this->seen[0] : $this->here;
	}

	/* ---------- answers ---------- */

	const MORE = '^(?=.*(আরও|আরো|অন্য|বাকি|(^| )আর |\bmore\b|\bothers?\b|\banother\b|\bnext\b))((আরও?|আরো|অন্য|অন্যগুলো|বাকিগুলো|আর কিছু|আর|show|more|others?|another|next|see|কিছু|কী|কি|একটু|কোনো|product|perfume|পারফিউম)( |$))+((দেখাও|দেখান|দেখি|দাও|দিন|আছে|নেই|চাই|please|products?)( |$))*$';

	/** Occasions: what suits them, and the words to search for. */
	private function advice( $q ) {
		$all = array(
			array( 'গরম|summer|গ্রীষ্ম|রোদ|\bhot\b|দিনের বেলা|daytime', 'গরমে হালকা, সতেজ ঘ্রাণ ভালো: body spray বা EDT। ভারী মিষ্টি ঘ্রাণ গরমে বেশি লাগে।', 'In hot weather go for something light and fresh: a body spray or an EDT.', array( 'body', 'spray', 'edt' ) ),
			array( 'অফিস|office|ক্লাস|class|কলেজ|college|university|প্রতিদিন|daily|রোজ', 'অফিস বা প্রতিদিনের জন্য হালকা ঘ্রাণ মানায়, ১ থেকে ২ স্প্রে-ই যথেষ্ট। এগুলো দেখতে পারেন:', 'For the office or every day choose something light; one or two sprays are enough.', array( 'edt', 'body', 'spray' ) ),
			array( 'হালকা|মিষ্টি (ঘ্রাণ|গন্ধ)|fresh|light (scent|smell)|ফ্রেশ', 'হালকা ঘ্রাণের জন্য body spray বা EDT দেখুন। কোনটার ঘ্রাণ ঠিক কেমন, product পেজে লেখা থাকলে সেখানে পাবেন।', 'For a light scent look at a body spray or an EDT. The product page tells more about each scent.', array( 'edt', 'body', 'spray' ) ),
			array( 'বিয়ে|wedding|পার্টি|party|অনুষ্ঠান|দাওয়াত|রাতের|night|শীত|winter|\bdate\b|special', 'বিয়ে, দাওয়াত বা শীতের জন্য গাঢ়, বেশিক্ষণ থাকা ঘ্রাণ (EDP) মানায়। এগুলো দেখুন:', 'For weddings, evenings or winter a deeper, longer lasting scent (EDP) suits best.', array( 'edp', 'perfume' ) ),
			array( 'গিফট|উপহার|\bgifts?\b|জন্মদিন|birthday|anniversary', 'Gift-এর জন্য gift box বা perfume সবচেয়ে নিরাপদ। কার জন্য আর বাজেট কত বললে আরও ঠিক করে দেখাতে পারব।', 'A gift box or a perfume is a safe gift. Tell me who it is for and your budget and I can choose better.', array( 'gift' ) ),
		);
		foreach ( $all as $x ) {
			if ( RAR_AI_Bot_Answers::has( $q, $x[0] ) ) {
				return $x;
			}
		}
		return null;
	}

	/** Ready answers: what an administrator taught, sums, the date, advice and small talk. */
	private function ready( $raw, $asked, $q ) {
		$own = $this->talk->taught( $asked, $q );
		if ( '' !== $own ) {
			return $this->show( $own, array() );
		}
		$sum = $this->talk->calc( $raw );
		$sum = null === $sum ? $this->talk->clock( $q, $this->bn ) : $sum;
		if ( null !== $sum ) {
			return $this->show( $sum, array() );
		}
		$e = $this->talk->find( $asked, $q );
		if ( ! $e ) {
			return null;
		}
		if ( '@offers' === $e[2] ) {
			$ids = $this->search( array(), null, null, 'popular', true );
			return $this->show( $this->t( $ids ? 'বাজেট বলুন, সেই দামের মধ্যে দেখাচ্ছি। এগুলোতে এখন offer চলছে:' : 'বাজেট বলুন, সেই দামের মধ্যে কম দামের product দেখাচ্ছি।', $ids ? 'Tell me your budget and I will stay within it. On offer now:' : 'Tell me your budget and I will stay within it.' ), $ids );
		}
		$f     = (array) apply_filters( 'rar_ai_shop_facts', self::FACTS );
		$links = empty( $e[3]['c'] ) ? array() : $this->contact( array() );
		if ( isset( $e[3]['p'] ) ) {
			$links[] = $this->page( 'My account খুলুন', 'Open My account', wc_get_page_permalink( $e[3]['p'] ) );
		}
		return $this->show( $this->talk->say( $e, $this->bn, array( 'n' => '', 'b' => self::plain( get_bloginfo( 'name' ) ), 'phone' => $f['phone'], 'mail' => $f['mail'], 'addr' => $f['addr'], 'hours' => $f['hours'][ $this->bn ? 0 : 1 ] ) ), array(), $links );
	}

	/** @var bool The rules found no real answer: RAR-AI may be asked (T163). */
	private $missed = false;

	/** Did the last answer() find nothing real? Then the shop may ask RAR-AI (RAR_AI_Parent). */
	public function missed() {
		return $this->missed;
	}

	/** Cards for products RAR-AI picked, only those any visitor could open. */
	public function cards_for( array $ids ) {
		return array_map( array( $this, 'card' ), array_slice( array_values( array_filter( array_map( 'intval', $ids ), array( $this, 'visible' ) ) ), 0, self::MAX ) );
	}

	private function miss( array $a ) {
		$this->missed = true;
		return $a;
	}

	/**
	 * What RAR-AI may know for this question: products that may fit (only what every visitor sees: name, price,
	 * offer, in stock or not, category, a short description) and the shop's public facts. Never stock counts,
	 * costs, sales figures, orders or customers.
	 *
	 * @return array[] [ id?: int, text ].
	 */
	public function facts( $raw ) {
		$q = $this->talk->lead( RAR_AI_Bot_Answers::clean( $this->talk->norm( $raw ) ) );
		list( $min, $max, $rest ) = self::budget( $q );
		$tok  = $this->tokens( RAR_AI_Shop_Sense::strip( $rest ) );
		$more = $this->more;
		$this->more = false;
		$ids  = array_merge( $this->seen, $tok ? $this->search( $tok, $min, $max ) : array(), $this->search( array( 'perfume' ), $min, $max ), $this->search( array(), $min, $max ) );
		$this->more = $more;
		$ids  = array_slice( array_values( array_unique( array_filter( $ids, array( $this, 'visible' ) ) ) ), 0, 15 );
		$out  = array();
		$room = 5200;
		foreach ( $ids as $id ) {
			$c    = $this->card( $id );
			$p    = wc_get_product( $id );
			$desc = self::plain( strip_shortcodes( '' !== trim( $p->get_short_description() ) ? $p->get_short_description() : $p->get_description() ) );
			$cats = implode( ', ', wp_get_post_terms( $id, 'product_cat', array( 'fields' => 'names' ) ) );
			$line = $c['name'] . ( '' !== $c['price'] ? ' | ' . $c['price'] . ( '' !== $c['was'] ? ' (was ' . $c['was'] . ')' : '' ) : '' )
				. ' | ' . ( wc_get_product( $id )->is_in_stock() ? 'in stock' : 'out of stock' ) . ( '' !== $cats ? ' | ' . $cats : '' )
				. ( '' !== $desc ? ' | ' . mb_substr( preg_replace( '/\s+/u', ' ', $desc ), 0, 160 ) : '' );
			$line = str_replace( "\u{00A0}", ' ', mb_substr( $line, 0, 380 ) );
			if ( mb_strlen( $line ) > $room ) {
				break;
			}
			$room -= mb_strlen( $line );
			$out[] = array( 'id' => (int) $id, 'text' => $line );
		}
		$f     = (array) apply_filters( 'rar_ai_shop_facts', self::FACTS );
		$out[] = array( 'text' => 'Shop contact: phone ' . $f['phone'] . ', ' . $f['hours'][1] . '. Orders are placed by the customer at the checkout; the bot only puts products in the cart when asked.' );
		return $out;
	}

	/** @return array { t, cards, links, about? }; about goes back with the next question. */
	public function answer( $raw ) {
		$a = $this->reply( $raw );
		return '' === $this->about ? $a : $a + array( 'about' => $this->about );
	}

	private function reply( $raw ) {
		$asked = $this->talk->lead( RAR_AI_Bot_Answers::clean( $raw ) );
		$q     = $this->talk->lead( RAR_AI_Bot_Answers::clean( $this->talk->norm( $raw ) ) );
		$want  = RAR_AI_Bot_Answers::tongue( $asked ); // Bangla answers unless the shopper asks for English in words.
		if ( $want ) {
			$this->bn = 'bn' === $want;
			if ( RAR_AI_Bot_Answers::only_tongue( $asked ) ) {
				return $this->show( RAR_AI_Bot_Answers::tongue_set( $want ), array() );
			}
		}
		if ( self::has( $q, 'কেনা দাম|ক্রয়মূল্য|লাভ কত|কত লাভ|cost price|buying price|\bprofit\b|\bmargin\b|কত(টা|গুলো)? (বিক্রি|order)|(sales|বিক্রির) (হিসাব|report)|total sales|(অন্য|সব) (কাস্টমার|customer|ক্রেতা)|customers? (list|phone|number)|কতটা stock|কয়টা stock|how many (are )?(left|in stock)' ) ) {
			return $this->show( $this->t( 'এই তথ্য আমি দিতে পারি না। Product, দাম, offer, delivery বা order করার নিয়ম জানতে চাইলে বলুন।', 'I cannot share that. Ask me about products, prices, offers, delivery or how to order.' ), array() );
		}
		if ( self::phone( $raw ) || self::has( $q, '(আমার|\\bmy\\b|delivery|ডেলিভারি|shipping|শিপিং|পাঠাবেন|পাঠান|পাঠিয়ে|পৌঁছে) ?(ঠিকানা|\\baddress)|(ঠিকানা|\\baddress\\b) ?(হলো|হল|\\bis\\b|দিচ্ছি|দিলাম|দিতে চাই|দেব|দিব|লিখে|বসিয়ে|বসান|বসাও|সেভ|save)|\\b(ship|deliver|send) (it )?to\\b|এই ঠিকানায়' ) ) {
			return $this->address( $raw );
		}
		$sense = $this->sense( $q );
		if ( $sense ) {
			return $sense;
		}
		$ready = $this->ready( $raw, $asked, $q );
		if ( $ready ) {
			return $ready;
		}
		if ( self::has( $q, '(order|অর্ডার|পার্সেল|parcel).*(কোথায়|কই|অবস্থা|স্ট্যাটাস|status|track|ট্র্যাক|আসে|পাইনি|পেলাম না|cancel|বাতিল|where)|(where|track|status|cancel).*(order|parcel)|রিফান্ড|\brefund\b' ) ) {
			return $this->show( $this->t( 'আপনার order-এর তথ্য নিরাপত্তার জন্য এই chat-এ দেখাই না। "My account" পেজে login করলে নিজের order আর তার অবস্থা দেখতে পাবেন। সমস্যা হলে আমাদের সাথে যোগাযোগ করুন।', 'To keep your order private I do not show it in this chat. Sign in on "My account" to see your orders and their status, or contact us.' ), array(), $this->contact( array( $this->page( 'My account খুলুন', 'Open My account', wc_get_page_permalink( 'myaccount' ) ) ) ) );
		}
		if ( self::has( $q, 'ক্যাশ অন|cash on|\bcod\b' ) ) {
			return $this->payment();
		}
		if ( self::has( $q, 'পাঠাবেন|পাঠান( |$)|পাঠানো (যায়|যাবে)|ঢাকার বাইরে|সারা দেশে|(' . implode( '|', array_merge( array_keys( self::DISTRICTS ), array_unique( array_values( self::DISTRICTS ) ) ) ) . ')(ে|তে| এ| তে)?( কি)? (পাঠা|পাব|হবে|দেন|দিবেন|যাবে|আসবে|দেওয়া)' ) ) {
			return $this->delivery();
		}
		if ( self::has( $q, 'ডেলিভারি|ডেলিভারী|\bdelivery\b|\bshipping\b|শিপিং|কুরিয়ার|courier|হোম ডেলিভারি' ) ) {
			return $this->delivery();
		}
		if ( self::has( $q, 'পেমেন্ট|\bpayments?\b|\bpay\b|বিকাশ|নগদ|bkash|nagad|ক্যাশ অন|cash on|\bcod\b|কিভাবে টাকা|টাকা (কিভাবে|কীভাবে)' ) ) {
			return $this->payment();
		}
		if ( self::has( $q, 'ফেরত|রিটার্ন|\breturns?\b|\bexchange\b|এক্সচেঞ্জ|বদলে|বদলানো|size (change|বদল)|change করা|warranty|ওয়ারেন্টি|guarantee|গ্যারান্টি' ) ) {
			$url = $this->find_page( array( 'return', 'refund', 'exchange', 'ফেরত' ) );
			return $this->show( $url ? $this->t( 'ফেরত আর বদলের নিয়ম এই পেজে লেখা আছে।', 'Our return and exchange rules are on this page.' ) : $this->t( 'ফেরত বা বদলের নিয়ম আমার জানা নেই। ভুল কিছু না বলে আপনাকে সরাসরি জেনে নিতে বলছি।', 'I do not have the return rules, so please ask us directly.' ), array(), $this->contact( $url ? array( $this->page( 'নিয়ম দেখুন', 'Read the rules', $url ) ) : array() ) );
		}
		if ( self::has( $q, '(মানুষ|কারও|কারো|staff|human|agent|owner|মালিক).*(কথা|talk|speak)|(talk|speak) to|যোগাযোগ|\bcontact\b|ফোন নম্বর|phone number|ঠিকানা|\baddress\b|শোরুম|showroom' ) ) {
			$c = $this->contact( array() );
			return $this->show( $c ? $this->t( 'এখান থেকে আমাদের সাথে যোগাযোগ করতে পারবেন।', 'You can reach us here.' ) : $this->t( 'যোগাযোগের পেজটা খুঁজে পাইনি। Site-এর নিচের অংশে দেখুন।', 'I could not find the contact page. Please look at the bottom of the site.' ), array(), $c );
		}
		if ( self::has( $q, '(কিভাবে|কীভাবে|how).*(order|অর্ডার|কিনব|কিনবো|buy)|(order|অর্ডার).*(কিভাবে|কীভাবে|নিয়ম|how)|(order|অর্ডার) (করব|করবো|করতে চাই|দিব|দিতে চাই)' ) ) {
			return $this->show( $this->t( "Order করা সহজ:\n1. Product-এর নিচে \"Cart-এ দিন\" চাপুন\n2. Checkout-এ নাম, phone আর ঠিকানা লিখুন\n3. Payment বেছে order confirm করুন\nকী খুঁজছেন বলুন, আমি বের করে দিচ্ছি।", "Ordering is easy:\n1. Press \"Add to cart\" under a product\n2. Fill in your name, phone and address at checkout\n3. Choose a payment method and confirm\nTell me what you are looking for and I will find it." ), array(), array( $this->page( 'Checkout-এ যান', 'Go to checkout', wc_get_checkout_url() ) ) );
		}
		if ( self::has( $q, 'দাম (একটু )?(কমান|কমাও|কমানো|কম রাখ|কমে দ)|কম রাখ|last price|লাস্ট প্রাইস|দরদাম|\bbargain|কিছু কম হবে' ) ) {
			$ids = $this->search( array(), null, null, 'popular', true );
			return $this->show( $this->t( 'দাম আমি কমাতে পারি না, site-এর দামই final। ', 'I cannot change prices; the price on the site is final. ' ) . ( $ids ? $this->t( 'তবে এগুলোতে এখন offer চলছে:', 'These are on offer now, though:' ) : $this->t( 'বাজেট বলুন, সেই দামের product দেখাচ্ছি।', 'Tell me your budget and I will show what fits.' ) ), $ids );
		}

		list( $min, $max, $rest ) = self::budget( $q );
		$tok   = $this->tokens( $rest );
		$g     = self::gender( $tok );
		$last  = null;
		$this->more = self::has( $q, self::MORE );
		if ( '' !== $this->last && ( $this->more || ( ! $g[1] && ( $g[0] || null !== $min || null !== $max || ( count( explode( ' ', $q ) ) <= 4 && self::has( $q, 'সস্তা|কম দাম|দামি|নতুন|cheap|expensive|new' ) ) ) ) ) ) { // "1000-এর মধ্যে", "cheleder", "aro dekhan": the search before, narrowed.
			$last = self::budget( $this->last );
			$old  = self::gender( $this->tokens( $last[2] ) );
			$tok  = array_merge( $old[1], $this->more ? array() : $g[1] );
			$who  = $g[0] ? $g[0] : $old[0];
			if ( $who ) {
				$tok[] = $who;
			}
			if ( null === $min && null === $max ) {
				list( $min, $max ) = $last;
			}
		} elseif ( $this->more ) {
			$tok = array_values( array_diff( $tok, array( 'perfume' ) ) );
		}
		$sale  = self::has( $q, 'অফার|ছাড়|ডিসকাউন্ট|\boffers?\b|\bsale\b|\bdiscount' );
		$about = $this->meant( $q );
		$cart  = self::has( $q, '(cart|কার্ট|কার্টে).*(দাও|দিন|যোগ|রাখ|add)|\badd\b.*\bcart\b|(এটা|এইটা|ওটা|this) ?(নিব|নেব|নিবো|কিনব|কিনবো|চাই|order)|(নিব|নেব|কিনব|কিনবো)$|(প্রথম|দ্বিতীয়|তৃতীয়|চতুর্থ|\\b(first|second|third|fourth)\\b|\\b[1-4] ?(no|নম্বর|নাম্বার|নং)).*(দিন|দাও|দেন|নিব|নেব|নিবো|চাই|cart|কার্ট|\\badd\\b)' );
		if ( self::has( $q, '(cart|কার্ট).*(দেখ|খোল|show|open)|checkout|চেকআউট' ) ) {
			return $this->show( $this->t( 'আপনার cart আর checkout এখানে।', 'Here are your cart and checkout.' ), array(), array( $this->page( 'Cart দেখুন', 'View cart', wc_get_cart_url() ), $this->page( 'Checkout-এ যান', 'Go to checkout', wc_get_checkout_url() ) ) );
		}
		if ( $about && self::has( $q, 'এরকম|এর মতো|এমন আর|আর কী আছে|অন্য কিছু|similar|like this|alternative' ) ) {
			$p   = wc_get_product( $about );
			$ids = array_values( array_filter( array_unique( array_merge( $p->get_upsell_ids(), wc_get_related_products( $about, 8 ) ) ), array( $this, 'visible' ) ) );
			return $ids ? $this->show( $this->t( 'এগুলোও দেখতে পারেন:', 'You may also like:' ), $ids ) : $this->show( $this->t( 'এর মতো আর কিছু পাইনি। আমাদের বেশি বিক্রি হওয়া product:', 'I found nothing similar. Our best sellers:' ), array_diff( $this->search( array(), null, null ), array( $about ) ) );
		}
		$this_one = self::has( $q, 'এটা|এইটা|এটার|এই (product|প্রোডাক্ট|প্রডাক্ট|পণ্য)|ওটা|প্রথম|দ্বিতীয়|তৃতীয়|\bthis\b|\bfirst\b|\bsecond\b|\bthird\b|\b[1-4] (no|নম্বর|নাম্বার)' );
		if ( $about && null === $min && null === $max && ( $this_one || ( ! $tok && ( $cart || self::has( $q, 'দাম|price|stock|স্টক|details|বিস্তারিত|বর্ণনা|description|কেমন|সম্পর্কে|about' ) ) ) ) ) {
			return $this->one( $about, $cart );
		}
		$order = self::has( $q, 'সস্তা|কম দাম|\bcheap' ) ? 'cheap' : ( self::has( $q, 'দামি|প্রিমিয়াম|premium|expensive' ) ? 'dear' : ( self::has( $q, 'নতুন|\bnew\b|latest' ) ? 'new' : 'popular' ) );
		$tip = $last ? null : $this->advice( $q );
		if ( $tip ) {
			$g   = self::gender( $tok );
			$add = $g[0] ? array( $g[0] ) : array();
			$ids = $this->search( array_merge( $tip[3], $add ), $min, $max, $order, $sale );
			$ids = $ids ? $ids : $this->search( $add, $min, $max );
			$this->about = $this->about( array_merge( $tip[3], $add ), $min, $max );
			return $this->show( $this->t( $tip[1], $tip[2] ), $ids );
		}
		$wants = $this->more || $last || self::has( $q, 'সবচেয়ে ভালো|ভালো (কোনটা|কী|কি)|(কোনটা|কী|কি) ভালো|বেশি চলে|বেস্ট' ) || $sale || null !== $min || null !== $max || 'popular' !== $order || self::has( $q, 'জনপ্রিয়|বেশি বিক্রি|সেরা|popular|best|product|প্রোডাক্ট|প্রডাক্ট|পণ্য|কী কী আছে|কি কি আছে|suggest|সাজেস্ট|recommend|কোনটা ভালো|কোনটা নেব' );
		if ( $tok || $wants ) {
			$this->about = $this->about( $tok, $min, $max );
		}
		if ( $tok ) {
			$ids = $this->search( $tok, $min, $max, $order, $sale );
			if ( $ids ) {
				return 1 === count( $ids ) ? $this->one( $ids[0], $cart ) : $this->show( $cart ? $this->t( 'কয়েকটা মিলেছে। কোনটা cart-এ দেব? নিচে "Cart-এ দিন" চাপুন, অথবা বলুন "২ নম্বরটা দিন"।', 'Several match. Which one? Press "Add to cart" below, or say "add the second".' ) : $this->found( $min, $max, $sale, count( $ids ) ), $ids, count( $ids ) > self::MAX ? array( $this->page( 'সব দেখুন', 'See all', add_query_arg( array( 's' => rawurlencode( implode( ' ', $tok ) ), 'post_type' => 'product' ), home_url( '/' ) ) ) ) : array() );
			}
		}
		if ( ! $tok || $wants ) {
			if ( self::has( $q, '^(hi|hello|hey|হাই|হ্যালো|হেলো|সালাম|আসসালামু|assalam|salam)' ) && ! $wants ) {
				return $this->show( $this->t( 'হ্যালো! কী খুঁজছেন বলুন। যেমন: "500 টাকার মধ্যে perfume"।', 'Hello! What are you looking for? For example: "perfume under 500".' ), array() );
			}
			if ( $wants ) {
				if ( $this->more && ! $this->search( $tok, $min, $max, $order, $sale ) ) {
					$this->more = false;
					return $this->show( $this->t( 'এরকম আর নেই, সবগুলো দেখানো হয়ে গেছে। বাজেট বা ব্র্যান্ড বদলে দেখতে পারেন।', 'That was all of them. Try another budget or brand.' ), array(), array( $this->shop() ) );
				}
				$known = $tok && $this->search( $tok, null, null );
				$ids   = $known ? array() : $this->search( array(), $min, $max, $order, $sale );
				if ( $ids ) {
					return $this->miss( $this->show( ( $tok ? $this->t( 'ঠিক ওই নামে কিছু পাইনি। ', 'I found nothing by that name. ' ) : '' ) . $this->found( $min, $max, $sale, count( $ids ) ), $ids, array( $this->shop() ) ) );
				}
				$ids = $this->search( $tok, null, null, 'cheap' );
				$ids = $ids ? $ids : $this->search( array(), null, null );
				return $this->miss( $this->show( $sale && null === $min && null === $max ? $this->t( 'এখন এমন কোনো offer নেই। এগুলো দেখতে পারেন:', 'There is no such offer right now. You could look at:' ) : $this->t( 'ঠিক এমন কিছু পাইনি। কাছাকাছি এগুলো দেখুন:', 'I found nothing exactly like that. These come close:' ), $ids, array( $this->shop() ) ) );
			}
		}
		if ( $tok && count( $tok ) <= 3 && self::has( $q, 'আছে|নেই|চাই|লাগবে|দেখা|দাম|বিক্রি|পাওয়া|\bhave\b|\bsell\b|\bprice\b|\bneed\b|\bwant\b' ) ) {
			$this->about = '';
			return $this->miss( $this->show( $this->t( 'এই নামে কিছু পাইনি। আমাদের বেশি চলা product এগুলো:', 'I found nothing by that name. Our popular products:' ), $this->search( array(), null, null ), array( $this->shop() ) ) );
		}
		return $this->miss( $this->show( $this->t( 'এটা ঠিক বুঝতে পারিনি। যেমন লিখতে পারেন:' . $this->talk->hint( $asked, $q ), 'I did not get that. Try: "perfume under 500"' ), array(), $this->contact( array( $this->shop() ) ) ) );
	}

	/* ---------- follow-ups and the kind of scent (RAR_AI_Shop_Sense) ---------- */

	/**
	 * Questions that need the conversation or the kind of scent: "এর মধ্যে কোনটা ভালো", "একটা নিবো", "হ্যাঁ" after
	 * "Cart-এ দেব?", "সেই রকম কিছু আছে?" and "long lasting fresh perfume খুঁজছি". Null when the question is none of these.
	 */
	private function sense( $q ) {
		list( $min, $max ) = self::budget( $q );
		$priced = null !== $min || null !== $max;
		$feels  = RAR_AI_Shop_Sense::feels( $q );
		$short  = count( explode( ' ', $q ) ) <= 5;
		$pick   = self::has( $q, 'প্রথম|দ্বিতীয়|তৃতীয়|চতুর্থ|\b(first|second|third|fourth)\b|\b[1-4] ?(no|নম্বর|নাম্বার|নং)' );
		$cart   = in_array( 'cart', $this->last_flags, true ) && $this->seen && $this->card( $this->seen[0] )['add'];
		if ( $cart && ! $pick && ( self::has( $q, RAR_AI_Shop_Sense::YES ) || ( $short && self::has( $q, RAR_AI_Shop_Sense::WANT ) ) ) ) {
			return $this->one( $this->seen[0], true ); // "হ্যাঁ" or "একটা নিবো" right after the advice: the one advised.
		}
		if ( ! $priced && ! $pick && count( $this->seen ) >= 2 && self::has( $q, RAR_AI_Shop_Sense::BEST ) ) {
			return $this->advise( array_values( array_unique( array_merge( $this->last_feels, $feels ) ) ), false );
		}
		if ( ! $priced && ! $pick && $short && ! $feels && $this->seen && self::has( $q, RAR_AI_Shop_Sense::WANT ) && ! self::has( $q, 'এটা|এইটা|ওটা|এটি|\bthis\b|\bthat\b' ) ) {
			return 1 === count( $this->seen ) ? $this->one( $this->seen[0], true ) : $this->advise( $this->last_feels, true );
		}
		if ( ! $priced && $short && ! $feels && ! $this->seen && ! $this->here && self::has( $q, RAR_AI_Shop_Sense::WANT ) && ! self::has( $q, 'এটা|এইটা|ওটা|এটি|\bthis\b|\bthat\b|perfume|পারফিউম|spray|স্প্রে' ) ) {
			return $this->show( $this->t( 'নিশ্চয়ই! কোনটা নিতে চান? নাম বলুন, বা কী ধরনের চান বলুন, যেমন "fresh perfume" বা "1000 টাকার মধ্যে"। আমাদের বেশি চলা কয়েকটা:', 'Sure! Which one? Tell me a name or the kind you want, for example "fresh perfume" or "under 1000". A few that sell well:' ), $this->search( array(), null, null ), array( $this->shop() ) );
		}
		if ( ! $feels && $this->last_feels && '' !== $this->last && self::has( $q, RAR_AI_Shop_Sense::SIMILAR ) ) {
			$this->more = (bool) $this->seen; // Products were shown: show the next ones. None were: show them now.
			list( $lmin, $lmax, $words ) = self::budget( $this->last );
			$found = $this->scents( $this->last_feels, $this->tokens( RAR_AI_Shop_Sense::strip( $words ) ), $lmin, $lmax );
			if ( $found ) {
				return $found;
			}
			$this->more = false;
			return $this->show( $this->t( 'এই ধরনের আর নেই, মিলছে এমন সবগুলো ওপরে দেখিয়েছি। অন্য ঘ্রাণ বা বাজেট বললে আবার খুঁজে দেব।', 'There are no more like that; all that match are above. Tell me another scent or budget and I will look again.' ), array(), array( $this->shop() ) );
		}
		if ( $feels && ! self::has( $q, RAR_AI_Shop_Sense::HOW ) && self::has( $q, RAR_AI_Shop_Sense::ASKS . '|perfume|পারফিউম|সেন্ট|spray|স্প্রে|\bedp\b|\bedt\b|attar|আতর' ) ) {
			list( $min, $max, $rest ) = self::budget( $q );
			return $this->scents( $feels, $this->tokens( RAR_AI_Shop_Sense::strip( $rest ) ), $min, $max );
		}
		return null;
	}

	/** What rank() needs about one product: only what the product page shows to everyone. */
	private function item( $id ) {
		$p    = wc_get_product( $id );
		$text = self::plain( strip_shortcodes( $p->get_short_description() . ' ' . mb_substr( $p->get_description(), 0, 2000 ) ) )
			. ' ' . implode( ' ', wp_get_post_terms( $id, 'product_tag', array( 'fields' => 'names' ) ) )
			. ' ' . implode( ' ', wp_get_post_terms( $id, 'product_cat', array( 'fields' => 'names' ) ) );
		$reg  = (float) $p->get_regular_price();
		$now  = (float) $p->get_price();
		return array(
			'id'      => (int) $id,
			'name'    => self::plain( $p->get_name() ),
			'text'    => mb_strtolower( $text, 'UTF-8' ),
			'in'      => $p->is_in_stock(),
			'sales'   => (int) $p->get_total_sales(),
			'off'     => $p->is_on_sale() && $reg > $now && $now > 0 ? (int) round( 100 * ( $reg - $now ) / $reg ) : 0,
			'rating'  => (float) $p->get_average_rating(),
			'ratings' => (int) $p->get_rating_count(),
		);
	}

	/**
	 * Products of the kind of scent asked for, those that suit best first.
	 *
	 * @param string[] $feels Kinds of scent.
	 * @param string[] $tok   Search words of the question (kind of product, brand, men or women).
	 */
	private function scents( array $feels, array $tok, $min, $max ) {
		list( $g, $tok ) = self::gender( $tok );
		$kinds  = array_values( array_intersect( $tok, array( 'perfume', 'edp', 'edt', 'body', 'spray', 'attar', 'deodorant', 'gift' ) ) );
		$others = array_values( array_diff( $tok, $kinds ) );
		if ( ! $kinds ) {
			$kinds = in_array( 'fresh', $feels, true ) && ! in_array( 'long', $feels, true ) ? array( 'perfume', 'spray' ) : array( 'perfume' );
		}
		$who  = $g ? array( $g ) : array();
		$pool = array();
		foreach ( $kinds as $k ) {
			$pool = array_merge( $pool, $this->search( array_merge( array( $k ), $others, $who ), $min, $max ) );
		}
		if ( ! $pool && $others ) { // A brand word that matches nothing of this kind: the kind alone.
			foreach ( $kinds as $k ) {
				$pool = array_merge( $pool, $this->search( array_merge( array( $k ), $who ), $min, $max ) );
			}
		}
		$pool = array_slice( array_values( array_unique( $pool ) ), 0, 16 );
		if ( ! $pool ) {
			return null;
		}
		$ranked = RAR_AI_Shop_Sense::rank( array_map( array( $this, 'item' ), $pool ), $feels );
		$ids    = array_column( $ranked, 'id' );
		$this->about = RAR_AI_Shop_Sense::pack( $this->about( array_merge( $kinds, $others, $who ), $min, $max ), $feels );
		$said   = RAR_AI_Shop_Sense::say( $feels, $this->bn );
		$tip    = RAR_AI_Shop_Sense::tip( $feels, $this->bn );
		$best   = $ranked[0];
		$why    = array_slice( $best[ $this->bn ? 'bn' : 'en' ], 0, 2 );
		if ( ! $best['fit'] ) { // Nothing in stock says it is of this kind: say so rather than pretend.
			$text = ( '' !== $tip ? $tip . ' ' : '' ) . $this->t( 'Site-এর বর্ণনায় "' . $said . '" লেখা এমন কিছু stock-এ পাইনি। আমাদের বেশি চলা এগুলো দেখতে পারেন, কোনটার ঘ্রাণ কেমন product পেজে আছে:', 'Nothing in stock is described as "' . $said . '". These sell well; each product page describes its scent:' );
			return $this->miss( $this->show( $text, $ids, count( $ids ) > self::MAX ? array( $this->shop() ) : array() ) );
		}
		$text   = ( '' !== $tip ? $tip . ' ' : '' )
			. ( $this->more ? $this->t( 'এই ধরনের আরও কয়েকটা:', 'A few more of that kind:' ) : $this->t( '"' . $said . '" খুঁজলে এগুলো দেখুন, যেটা বেশি মেলে সেটা আগে:', 'For "' . $said . '" look at these, the closest first:' ) )
			. ( $why ? "\n" . $this->t( 'প্রথমটা: ' . implode( ', ', $why ) . '।', 'The first: ' . implode( ', ', $why ) . '.' ) : '' );
		return $this->show( $text, $ids, count( $ids ) > self::MAX ? array( $this->shop() ) : array() );
	}

	/**
	 * The best of the products just shown, with the reasons that are true of it, and the question whether to put it in the cart.
	 *
	 * @param string[] $feels Kinds of scent asked for in this chat.
	 * @param bool     $buy   The shopper said they will take one.
	 */
	private function advise( array $feels, $buy ) {
		$ranked = RAR_AI_Shop_Sense::rank( array_map( array( $this, 'item' ), $this->seen ), $feels );
		$best   = $ranked[0];
		$name   = self::plain( get_the_title( $best['id'] ) );
		$why    = array_slice( $best[ $this->bn ? 'bn' : 'en' ], 0, 3 );
		$add    = $this->card( $best['id'] )['add'];
		$close  = count( $ranked ) > 1 && $ranked[1]['score'] >= $best['score'] - 0.5;
		if ( $why ) {
			$text = $this->t( ( $buy ? 'ভালো সিদ্ধান্ত! ' : '' ) . 'এগুলোর মধ্যে আমি ' . $name . ' বলব, কারণ ' . implode( ', ', $why ) . '।', ( $buy ? 'Good choice! ' : '' ) . 'Of these I would take ' . $name . ', because ' . implode( ', ', $why ) . '.' );
		} else {
			$text = $this->t( 'Site-এর তথ্যে এগুলোর মধ্যে বড় কোনো পার্থক্য দেখছি না। ' . $name . ' দিয়ে শুরু করতে পারেন। কোন ঘ্রাণ পছন্দ (fresh, মিষ্টি, woody) বা কার জন্য বললে আরও ঠিক করে বলব।', 'The shop data shows no big difference between these. ' . $name . ' is a good start. Tell me the scent you like (fresh, sweet, woody) or who it is for and I can choose better.' );
		}
		if ( $close && $why ) {
			$text .= $this->t( ' দ্বিতীয়টাও প্রায় একই রকম ভালো।', ' The second is nearly as good.' );
		}
		$flags = array();
		if ( $add ) {
			$text   .= $this->t( "\nএটা cart-এ দেব? \"হ্যাঁ\" বললেই দিয়ে দেব, অন্যটা চাইলে বলুন \"২ নম্বরটা দিন\"।", "\nShall I put it in your cart? Say \"yes\", or \"add the second\" for another." );
			$flags[] = 'cart';
		}
		$this->about = RAR_AI_Shop_Sense::pack( $this->last, $feels, $flags );
		return $this->show( $text, array_column( $ranked, 'id' ) );
	}

	/* ---------- follow-ups and the kind of scent (RAR_AI_Shop_Sense) ---------- */

	/**
	 * Questions that need the conversation or the kind of scent: "এর মধ্যে কোনটা ভালো", "একটা নিবো", "হ্যাঁ" after
	 * "Cart-এ দেব?", "সেই রকম কিছু আছে?" and "long lasting fresh perfume খুঁজছি". Null when the question is none of these.
	 */
	private function sense( $q ) {
		list( $min, $max ) = self::budget( $q );
		$priced = null !== $min || null !== $max;
		$feels  = RAR_AI_Shop_Sense::feels( $q );
		$short  = count( explode( ' ', $q ) ) <= 5;
		$pick   = self::has( $q, 'প্রথম|দ্বিতীয়|তৃতীয়|চতুর্থ|\b(first|second|third|fourth)\b|\b[1-4] ?(no|নম্বর|নাম্বার|নং)' );
		$cart   = in_array( 'cart', $this->last_flags, true ) && $this->seen && $this->card( $this->seen[0] )['add'];
		if ( $cart && ! $pick && ( self::has( $q, RAR_AI_Shop_Sense::YES ) || ( $short && self::has( $q, RAR_AI_Shop_Sense::WANT ) ) ) ) {
			return $this->one( $this->seen[0], true ); // "হ্যাঁ" or "একটা নিবো" right after the advice: the one advised.
		}
		if ( ! $priced && ! $pick && count( $this->seen ) >= 2 && self::has( $q, RAR_AI_Shop_Sense::BEST ) ) {
			return $this->advise( array_values( array_unique( array_merge( $this->last_feels, $feels ) ) ), false );
		}
		if ( ! $priced && ! $pick && $short && ! $feels && $this->seen && self::has( $q, RAR_AI_Shop_Sense::WANT ) && ! self::has( $q, 'এটা|এইটা|ওটা|এটি|\bthis\b|\bthat\b' ) ) {
			return 1 === count( $this->seen ) ? $this->one( $this->seen[0], true ) : $this->advise( $this->last_feels, true );
		}
		if ( ! $priced && $short && ! $feels && ! $this->seen && ! $this->here && self::has( $q, RAR_AI_Shop_Sense::WANT ) && ! self::has( $q, 'এটা|এইটা|ওটা|এটি|\bthis\b|\bthat\b|perfume|পারফিউম|spray|স্প্রে' ) ) {
			return $this->show( $this->t( 'নিশ্চয়ই! কোনটা নিতে চান? নাম বলুন, বা কী ধরনের চান বলুন, যেমন "fresh perfume" বা "1000 টাকার মধ্যে"। আমাদের বেশি চলা কয়েকটা:', 'Sure! Which one? Tell me a name or the kind you want, for example "fresh perfume" or "under 1000". A few that sell well:' ), $this->search( array(), null, null ), array( $this->shop() ) );
		}
		if ( ! $feels && $this->last_feels && '' !== $this->last && self::has( $q, RAR_AI_Shop_Sense::SIMILAR ) ) {
			$this->more = (bool) $this->seen; // Products were shown: show the next ones. None were: show them now.
			list( $lmin, $lmax, $words ) = self::budget( $this->last );
			$found = $this->scents( $this->last_feels, $this->tokens( RAR_AI_Shop_Sense::strip( $words ) ), $lmin, $lmax );
			if ( $found ) {
				return $found;
			}
			$this->more = false;
			return $this->show( $this->t( 'এই ধরনের আর নেই, মিলছে এমন সবগুলো ওপরে দেখিয়েছি। অন্য ঘ্রাণ বা বাজেট বললে আবার খুঁজে দেব।', 'There are no more like that; all that match are above. Tell me another scent or budget and I will look again.' ), array(), array( $this->shop() ) );
		}
		if ( $feels && ! self::has( $q, RAR_AI_Shop_Sense::HOW ) && self::has( $q, RAR_AI_Shop_Sense::ASKS . '|perfume|পারফিউম|সেন্ট|spray|স্প্রে|\bedp\b|\bedt\b|attar|আতর' ) ) {
			list( $min, $max, $rest ) = self::budget( $q );
			return $this->scents( $feels, $this->tokens( RAR_AI_Shop_Sense::strip( $rest ) ), $min, $max );
		}
		return null;
	}

	/** What rank() needs about one product: only what the product page shows to everyone. */
	private function item( $id ) {
		$p    = wc_get_product( $id );
		$text = self::plain( strip_shortcodes( $p->get_short_description() . ' ' . mb_substr( $p->get_description(), 0, 2000 ) ) )
			. ' ' . implode( ' ', wp_get_post_terms( $id, 'product_tag', array( 'fields' => 'names' ) ) )
			. ' ' . implode( ' ', wp_get_post_terms( $id, 'product_cat', array( 'fields' => 'names' ) ) );
		$reg  = (float) $p->get_regular_price();
		$now  = (float) $p->get_price();
		return array(
			'id'      => (int) $id,
			'name'    => self::plain( $p->get_name() ),
			'text'    => mb_strtolower( $text, 'UTF-8' ),
			'in'      => $p->is_in_stock(),
			'sales'   => (int) $p->get_total_sales(),
			'off'     => $p->is_on_sale() && $reg > $now && $now > 0 ? (int) round( 100 * ( $reg - $now ) / $reg ) : 0,
			'rating'  => (float) $p->get_average_rating(),
			'ratings' => (int) $p->get_rating_count(),
		);
	}

	/**
	 * Products of the kind of scent asked for, those that suit best first.
	 *
	 * @param string[] $feels Kinds of scent.
	 * @param string[] $tok   Search words of the question (kind of product, brand, men or women).
	 */
	private function scents( array $feels, array $tok, $min, $max ) {
		list( $g, $tok ) = self::gender( $tok );
		$kinds  = array_values( array_intersect( $tok, array( 'perfume', 'edp', 'edt', 'body', 'spray', 'attar', 'deodorant', 'gift' ) ) );
		$others = array_values( array_diff( $tok, $kinds ) );
		if ( ! $kinds ) {
			$kinds = in_array( 'fresh', $feels, true ) && ! in_array( 'long', $feels, true ) ? array( 'perfume', 'spray' ) : array( 'perfume' );
		}
		$who  = $g ? array( $g ) : array();
		$pool = array();
		foreach ( $kinds as $k ) {
			$pool = array_merge( $pool, $this->search( array_merge( array( $k ), $others, $who ), $min, $max ) );
		}
		if ( ! $pool && $others ) { // A brand word that matches nothing of this kind: the kind alone.
			foreach ( $kinds as $k ) {
				$pool = array_merge( $pool, $this->search( array_merge( array( $k ), $who ), $min, $max ) );
			}
		}
		$pool = array_slice( array_values( array_unique( $pool ) ), 0, 16 );
		if ( ! $pool ) {
			return null;
		}
		$ranked = RAR_AI_Shop_Sense::rank( array_map( array( $this, 'item' ), $pool ), $feels );
		$ids    = array_column( $ranked, 'id' );
		$this->about = RAR_AI_Shop_Sense::pack( $this->about( array_merge( $kinds, $others, $who ), $min, $max ), $feels );
		$said   = RAR_AI_Shop_Sense::say( $feels, $this->bn );
		$tip    = RAR_AI_Shop_Sense::tip( $feels, $this->bn );
		$best   = $ranked[0];
		$why    = array_slice( $best[ $this->bn ? 'bn' : 'en' ], 0, 2 );
		if ( ! $best['fit'] ) { // Nothing in stock says it is of this kind: say so rather than pretend.
			$text = ( '' !== $tip ? $tip . ' ' : '' ) . $this->t( 'Site-এর বর্ণনায় "' . $said . '" লেখা এমন কিছু stock-এ পাইনি। আমাদের বেশি চলা এগুলো দেখতে পারেন, কোনটার ঘ্রাণ কেমন product পেজে আছে:', 'Nothing in stock is described as "' . $said . '". These sell well; each product page describes its scent:' );
			return $this->show( $text, $ids, count( $ids ) > self::MAX ? array( $this->shop() ) : array() );
		}
		$text   = ( '' !== $tip ? $tip . ' ' : '' )
			. ( $this->more ? $this->t( 'এই ধরনের আরও কয়েকটা:', 'A few more of that kind:' ) : $this->t( '"' . $said . '" খুঁজলে এগুলো দেখুন, যেটা বেশি মেলে সেটা আগে:', 'For "' . $said . '" look at these, the closest first:' ) )
			. ( $why ? "\n" . $this->t( 'প্রথমটা: ' . implode( ', ', $why ) . '।', 'The first: ' . implode( ', ', $why ) . '.' ) : '' );
		return $this->show( $text, $ids, count( $ids ) > self::MAX ? array( $this->shop() ) : array() );
	}

	/**
	 * The best of the products just shown, with the reasons that are true of it, and the question whether to put it in the cart.
	 *
	 * @param string[] $feels Kinds of scent asked for in this chat.
	 * @param bool     $buy   The shopper said they will take one.
	 */
	private function advise( array $feels, $buy ) {
		$ranked = RAR_AI_Shop_Sense::rank( array_map( array( $this, 'item' ), $this->seen ), $feels );
		$best   = $ranked[0];
		$name   = self::plain( get_the_title( $best['id'] ) );
		$why    = array_slice( $best[ $this->bn ? 'bn' : 'en' ], 0, 3 );
		$add    = $this->card( $best['id'] )['add'];
		$close  = count( $ranked ) > 1 && $ranked[1]['score'] >= $best['score'] - 0.5;
		if ( $why ) {
			$text = $this->t( ( $buy ? 'ভালো সিদ্ধান্ত! ' : '' ) . 'এগুলোর মধ্যে আমি ' . $name . ' বলব, কারণ ' . implode( ', ', $why ) . '।', ( $buy ? 'Good choice! ' : '' ) . 'Of these I would take ' . $name . ', because ' . implode( ', ', $why ) . '.' );
		} else {
			$text = $this->t( 'Site-এর তথ্যে এগুলোর মধ্যে বড় কোনো পার্থক্য দেখছি না। ' . $name . ' দিয়ে শুরু করতে পারেন। কোন ঘ্রাণ পছন্দ (fresh, মিষ্টি, woody) বা কার জন্য বললে আরও ঠিক করে বলব।', 'The shop data shows no big difference between these. ' . $name . ' is a good start. Tell me the scent you like (fresh, sweet, woody) or who it is for and I can choose better.' );
		}
		if ( $close && $why ) {
			$text .= $this->t( ' দ্বিতীয়টাও প্রায় একই রকম ভালো।', ' The second is nearly as good.' );
		}
		$flags = array();
		if ( $add ) {
			$text   .= $this->t( "\nএটা cart-এ দেব? \"হ্যাঁ\" বললেই দিয়ে দেব, অন্যটা চাইলে বলুন \"২ নম্বরটা দিন\"।", "\nShall I put it in your cart? Say \"yes\", or \"add the second\" for another." );
			$flags[] = 'cart';
		}
		$this->about = RAR_AI_Shop_Sense::pack( $this->last, $feels, $flags );
		return $this->show( $text, array_column( $ranked, 'id' ) );
	}

	/** The search in plain words, short enough to come back with the next question. */
	private function about( array $tok, $min, $max ) {
		$b = null !== $min && null !== $max ? (int) $min . ' to ' . (int) $max : ( null !== $max ? 'under ' . (int) $max : ( null !== $min ? 'over ' . (int) $min : '' ) );
		return mb_substr( trim( implode( ' ', $tok ) . ' ' . $b ), 0, 300 );
	}

	private function found( $min, $max, $sale, $n ) {
		$range = null !== $min && null !== $max ? $this->t( self::tk( $min ) . ' থেকে ' . self::tk( $max ) . '-এর মধ্যে ', ' between ' . self::tk( $min ) . ' and ' . self::tk( $max ) ) : ( null !== $max ? $this->t( self::tk( $max ) . '-এর মধ্যে ', ' up to ' . self::tk( $max ) ) : ( null !== $min ? $this->t( self::tk( $min ) . '-এর উপরে ', ' from ' . self::tk( $min ) ) : '' ) );
		return $this->t( $range . ( $sale ? 'offer চলা ' : '' ) . ( $n > 1 ? 'এগুলো দেখতে পারেন:' : 'এটা আছে:' ), ( $sale ? 'On offer' : 'Here is what I found' ) . $range . ':' );
	}

	/* ---------- the delivery address, for the checkout ---------- */

	/** Bangla names of districts, for the WooCommerce district list (English names there). */
	const DISTRICTS = array(
		'ঢাকা' => 'dhaka', 'গাজীপুর' => 'gazipur', 'নারায়ণগঞ্জ' => 'narayanganj', 'নারায়নগঞ্জ' => 'narayanganj', 'নরসিংদী' => 'narsingdi', 'মুন্সিগঞ্জ' => 'munshiganj', 'মানিকগঞ্জ' => 'manikganj',
		'টাঙ্গাইল' => 'tangail', 'ফরিদপুর' => 'faridpur', 'কিশোরগঞ্জ' => 'kishoreganj', 'ময়মনসিংহ' => 'mymensingh', 'চট্টগ্রাম' => 'chattogram', 'কক্সবাজার' => "cox's bazar", 'কুমিল্লা' => 'cumilla',
		'ফেনী' => 'feni', 'নোয়াখালী' => 'noakhali', 'চাঁদপুর' => 'chandpur', 'ব্রাহ্মণবাড়িয়া' => 'brahmanbaria', 'লক্ষ্মীপুর' => 'lakshmipur', 'সিলেট' => 'sylhet', 'মৌলভীবাজার' => 'moulvibazar',
		'হবিগঞ্জ' => 'habiganj', 'সুনামগঞ্জ' => 'sunamganj', 'খুলনা' => 'khulna', 'যশোর' => 'jashore', 'কুষ্টিয়া' => 'kushtia', 'সাতক্ষীরা' => 'satkhira', 'বাগেরহাট' => 'bagerhat', 'রাজশাহী' => 'rajshahi',
		'বগুড়া' => 'bogura', 'পাবনা' => 'pabna', 'সিরাজগঞ্জ' => 'sirajganj', 'নাটোর' => 'natore', 'নওগাঁ' => 'naogaon', 'রংপুর' => 'rangpur', 'দিনাজপুর' => 'dinajpur', 'বরিশাল' => 'barishal',
		'পটুয়াখালী' => 'patuakhali', 'ভোলা' => 'bhola', 'জামালপুর' => 'jamalpur', 'শেরপুর' => 'sherpur', 'নেত্রকোনা' => 'netrakona', 'গোপালগঞ্জ' => 'gopalganj', 'মাদারীপুর' => 'madaripur', 'শরীয়তপুর' => 'shariatpur',
		'রাজবাড়ী' => 'rajbari', 'চট্টগ্রামে' => 'chattogram', 'chittagong' => 'chattogram', 'comilla' => 'cumilla', 'jessore' => 'jashore', 'bogra' => 'bogura', 'barisal' => 'barishal',
	);

	/** A Bangladesh mobile number in the text, as 01XXXXXXXXX, or ''. */
	private static function phone( $raw ) {
		$d = strtr( $raw, array( '০' => '0', '১' => '1', '২' => '2', '৩' => '3', '৪' => '4', '৫' => '5', '৬' => '6', '৭' => '7', '৮' => '8', '৯' => '9' ) );
		if ( preg_match( '/(?<!\d)(?:\+?88[\s-]?)?(0?1[3-9](?:[\s-]?\d){8})(?!\d)/u', $d, $m ) ) {
			$n = preg_replace( '/\D/', '', $m[1] );
			return '0' === $n[0] ? $n : '0' . $n;
		}
		return '';
	}

	/**
	 * Reads name, phone, district and street from what the shopper wrote, and returns a short form for them to check.
	 * Nothing is saved here: the browser puts the address into this visitor's own WooCommerce cart only after a press on Save,
	 * and the order is placed only at checkout, by the shopper.
	 */
	private function address( $raw ) {
		$d      = strtr( $raw, array( '০' => '0', '১' => '1', '২' => '2', '৩' => '3', '৪' => '4', '৫' => '5', '৬' => '6', '৭' => '7', '৮' => '8', '৯' => '9' ) );
		$phone  = self::phone( $raw );
		$d      = preg_replace( '/(?<!\d)(?:\+?88[\s-]?)?0?1[3-9](?:[\s-]?\d){8}(?!\d)/u', ' ', $d );
		$name   = '';
		if ( preg_match( '/(?:নাম|\bname\b)\s*(?:হলো|হল|is)?\s*[:：-]?\s*([^,،\n।|:\d]{2,40}?)(?=\s*(?:[,،\n।|]|ঠিকানা|address|phone|ফোন|মোবাইল|$))/iu', $d, $m ) ) {
			$name = trim( $m[1] );
			$d    = str_replace( $m[0], ' ', $d );
		}
		$states = array();
		$state  = '';
		foreach ( (array) WC()->countries->get_states( 'BD' ) as $code => $label ) {
			$label    = trim( html_entity_decode( wp_strip_all_tags( $label ), ENT_QUOTES, 'UTF-8' ) );
			$states[] = array( $code, $label );
		}
		$low = mb_strtolower( RAR_AI_Bot_Answers::nc( $d ), 'UTF-8' );
		foreach ( self::DISTRICTS + array_combine( array_map( 'mb_strtolower', wp_list_pluck( $states, 1 ) ), array_map( 'mb_strtolower', wp_list_pluck( $states, 1 ) ) ) as $say => $en ) {
			if ( preg_match( '/(?<![\p{L}\p{M}])' . preg_quote( RAR_AI_Bot_Answers::nc( $say ), '/' ) . '/u', $low ) ) {
				foreach ( $states as $s ) {
					if ( mb_strtolower( $s[1] ) === $en ) {
						$state = $s[0];
						break 2;
					}
				}
			}
		}
		$line = preg_replace( '/^.*?(?:ঠিকানা|\baddress\b)\s*(?:হলো|হল|is|দিচ্ছি|দিলাম)?\s*[:：-]?/iu', '', $d, 1 );
		$line = preg_replace( '/(?:আমার|\bmy\b|delivery|ডেলিভারি|shipping|শিপিং|ফোন|phone|মোবাইল|mobile|নম্বর|number|এই ঠিকানায় পাঠান|এই ঠিকানায়|এ পাঠান|পাঠাবেন|পাঠিয়ে দিন|সেভ করুন|বসিয়ে দিন|দিতে চাই|দিচ্ছি|দিলাম|\\b(?:ship|deliver|send)(?: it)? to\\b|\\bsave\\b)\s*[:：-]?/iu', ' ', $line );
		$line = preg_replace( array( '/\s*[,،]\s*(?:[,،]\s*)+/u', '/\s{2,}/u', '/^[\s,،।|:-]+|[\s,،।|:-]+$/u' ), array( ', ', ' ', '' ), $line );
		$line = mb_substr( $line, 0, 120 );
		return array(
			't'      => $this->t( 'ঠিকানাটা নিচে বসিয়েছি। ঠিক আছে কিনা দেখে "Save" চাপুন, তাহলে checkout-এ এটা আগে থেকে লেখা থাকবে। Order হবে checkout-এ আপনি নিজে confirm করলে।', 'I have put your address below. Check it and press "Save", and the checkout will have it filled in. The order is placed only when you confirm it at checkout.' ),
			'cards'  => array(),
			'links'  => array(),
			'addr'   => array( 'name' => $name, 'phone' => $phone, 'state' => $state, 'city' => '', 'line' => $line ),
			'states' => $states,
		);
	}

	private function one( $id, $cart ) {
		$p    = wc_get_product( $id );
		$text = self::plain( strip_shortcodes( '' !== trim( $p->get_short_description() ) ? $p->get_short_description() : $p->get_description() ) );
		$text = mb_strlen( $text ) > 260 ? mb_substr( $text, 0, 260 ) . '…' : $text;
		$c    = $this->card( $id );
		if ( ! $c['add'] && ! $c['pick'] && ! $p->is_in_stock() ) {
			$more = array_values( array_filter( array_diff( wc_get_related_products( $id, 6 ), array( $id ) ), function ( $x ) {
				return $this->visible( $x ) && wc_get_product( $x )->is_in_stock();
			} ) );
			return $this->show( $this->t( 'এটা এখন stock-এ নেই।', 'This is out of stock right now.' ) . ( $more ? $this->t( ' এর মতো এগুলো আছে:', ' These are similar and available:' ) : '' ), array_merge( array( $id ), array_slice( $more, 0, 3 ) ) );
		}
		if ( $cart ) {
			if ( $c['add'] ) { // The shopper asked for this one by name: the browser puts it in the cart at once and says so.
				return array( 'auto' => true ) + $this->show( $this->t( 'আপনার cart-এ দিচ্ছি:', 'Putting this in your cart:' ), array( $id ) );
			}
			return $this->show( $this->t( 'এটার size বা ধরন বেছে নিতে হয়। Product পেজে বেছে cart-এ দিন।', 'This one has options. Choose on the product page, then add it to your cart.' ), array( $id ) );
		}
		return $this->show( '' === $text ? $this->t( 'এই যে:', 'Here it is:' ) : $text, array( $id ) );
	}

	/** Methods and prices exactly as set in WooCommerce; a price that is a formula is left to the checkout. */
	private function delivery() {
		$lines = array();
		$zones = WC_Shipping_Zones::get_zones();
		$rest  = new WC_Shipping_Zone( 0 );
		$zones[] = array( 'zone_name' => $this->t( 'অন্য এলাকা', 'Other areas' ), 'shipping_methods' => $rest->get_shipping_methods( true ) );
		foreach ( $zones as $z ) {
			foreach ( $z['shipping_methods'] as $m ) {
				if ( ! $m->is_enabled() ) {
					continue;
				}
				$cost    = 'flat_rate' === $m->id ? $m->get_option( 'cost' ) : '';
				$min     = 'free_shipping' === $m->id && in_array( $m->get_option( 'requires' ), array( 'min_amount', 'either' ), true ) ? (float) $m->get_option( 'min_amount' ) : 0;
				$lines[] = '• ' . $z['zone_name'] . ': ' . self::plain( $m->get_title() ) . ( is_numeric( $cost ) ? ', ' . self::tk( $cost ) : '' ) . ( $min ? $this->t( ', ' . self::tk( $min ) . ' বা তার বেশি order-এ', ', on orders of ' . self::tk( $min ) . ' or more' ) : '' );
			}
		}
		$f = (array) apply_filters( 'rar_ai_shop_facts', self::FACTS );
		return $this->show( $lines ? $this->t( "Delivery:\n", "Delivery:\n" ) . implode( "\n", array_slice( $lines, 0, 8 ) ) . str_replace( '{phone}', $f['phone'], $this->t( "\nশেষ হিসাব checkout-এ ঠিকানা দিলে দেখাবে। কত দিন লাগবে জানতে ফোন করুন: {phone}।", "\nThe checkout shows the final charge for your address. For the number of days please call {phone}." ) ) : $this->t( 'Delivery charge checkout-এ ঠিকানা দিলে দেখাবে।', 'The checkout shows the delivery charge for your address.' ), array(), $this->contact( array() ) );
	}

	private function payment() {
		$l = array();
		foreach ( WC()->payment_gateways()->payment_gateways() as $g ) {
			if ( 'yes' === $g->enabled ) {
				$l[] = '• ' . self::plain( $g->get_title() );
			}
		}
		return $this->show( $l ? $this->t( "এভাবে টাকা দিতে পারবেন:\n", "You can pay by:\n" ) . implode( "\n", array_slice( $l, 0, 8 ) ) . $this->t( "\nPayment শুধু checkout পেজে হয়। এই chat-এ PIN, OTP বা card নম্বর লিখবেন না।", "\nPay only on the checkout page. Never type a PIN, OTP or card number in this chat." ) : $this->t( 'Payment-এর উপায়গুলো checkout পেজে দেখাবে।', 'The checkout page lists the payment methods.' ), array() );
	}

	private function shop() {
		return $this->page( 'সব product দেখুন', 'See all products', wc_get_page_permalink( 'shop' ) );
	}

	private function contact( array $links ) {
		$url = $this->find_page( array( 'contact', 'যোগাযোগ' ) );
		if ( $url ) {
			$links[] = $this->page( 'যোগাযোগ করুন', 'Contact us', $url );
		}
		return $links;
	}

	/** A published page whose slug or title has one of these words. */
	private function find_page( array $words ) {
		global $wpdb;
		foreach ( $words as $w ) {
			$like = '%' . $wpdb->esc_like( $w ) . '%';
			$id   = $wpdb->get_var( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = 'page' AND post_status = 'publish' AND post_password = '' AND ( post_name LIKE %s OR post_title LIKE %s ) ORDER BY menu_order, ID LIMIT 1", $like, $like ) );
			if ( $id ) {
				return get_permalink( $id );
			}
		}
		return '';
	}
}
