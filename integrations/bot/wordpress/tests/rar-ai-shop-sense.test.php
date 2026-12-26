<?php
/**
 * The shoppers' bot in a conversation, without WordPress: a few made-up products in SQLite behind a small stand-in for
 * $wpdb and the WooCommerce calls the bot uses. Checks follow-ups ("এর মধ্যে কোনটা ভালো", "একটা নিবো", "হ্যাঁ"),
 * the kind of scent ("long lasting fresh") and that every reason given is true of the product.
 *   node integrations/bot/build.mjs && php integrations/bot/wordpress/tests/rar-ai-shop-sense.test.php
 * Needs php with pdo_sqlite. No network, no live site, no AI.
 */
if ( 'cli' !== PHP_SAPI ) {
	exit;
}
define( 'ABSPATH', '/' );
define( 'MINUTE_IN_SECONDS', 60 );
$inc = __DIR__ . '/../../dist/nabiad.com/wp-content/plugins/rar-ai-admin/includes';
if ( ! is_dir( $inc ) ) {
	fwrite( STDERR, "Run node integrations/bot/build.mjs first.\n" );
	exit( 1 );
}

/* ---------- made-up shop ---------- */
// [ id, name, regular, sale or 0, sales, stock, short description, category, tags ]
$GLOBALS['P'] = array(
	array( 101, 'Demo Ocean EDT 100ml For Men', 1690, 1250, 40, 'instock', 'A fresh aquatic scent with citrus and mint.', 'Perfume', '' ),
	array( 102, 'Demo Night Oud Eau de Parfum 100ml For Men', 2400, 0, 12, 'instock', 'Deep woody oud with amber. Long lasting.', 'Perfume', 'oud' ),
	array( 103, 'Demo Breeze Eau de Parfum 100ml', 1990, 1590, 25, 'instock', 'Fresh bergamot and green notes, lasts all day.', 'Perfume', 'unisex' ),
	array( 104, 'Demo Rose EDT For Women 100ml', 1690, 1250, 60, 'instock', 'Soft floral rose and peony.', 'Perfume', '' ),
	array( 105, 'Demo Lemon Body Spray 200ml', 450, 0, 80, 'instock', 'Light lemon body spray.', 'Body Spray', '' ),
	array( 106, 'Demo Vanilla EDP 50ml', 1500, 0, 5, 'outofstock', 'Sweet vanilla and tonka.', 'Perfume', '' ),
	array( 107, 'Demo Classic EDT 100ml For Men', 1290, 0, 30, 'instock', 'A classic scent for every day.', 'Perfume', '' ),
);

$db = new PDO( 'sqlite::memory:' );
$db->exec( 'CREATE TABLE wp_posts (ID INTEGER PRIMARY KEY, post_title TEXT, post_type TEXT, post_status TEXT, post_password TEXT, post_date TEXT)' );
$db->exec( 'CREATE TABLE wp_wc_product_meta_lookup (product_id INTEGER, sku TEXT, min_price REAL, max_price REAL, total_sales INTEGER, stock_status TEXT)' );
$db->exec( 'CREATE TABLE wp_terms (term_id INTEGER PRIMARY KEY, name TEXT)' );
$db->exec( 'CREATE TABLE wp_term_taxonomy (term_taxonomy_id INTEGER PRIMARY KEY, term_id INTEGER, taxonomy TEXT)' );
$db->exec( 'CREATE TABLE wp_term_relationships (object_id INTEGER, term_taxonomy_id INTEGER)' );
$terms = array();
foreach ( $GLOBALS['P'] as $i => $p ) {
	$price = $p[3] ? $p[3] : $p[2];
	$db->prepare( 'INSERT INTO wp_posts VALUES (?,?,?,?,?,?)' )->execute( array( $p[0], $p[1], 'product', 'publish', '', '2026-12-' . sprintf( '%02d', $i + 1 ) ) );
	$db->prepare( 'INSERT INTO wp_wc_product_meta_lookup VALUES (?,?,?,?,?,?)' )->execute( array( $p[0], 'SKU' . $p[0], $price, $price, $p[4], $p[5] ) );
	foreach ( array( 'product_cat' => $p[7], 'product_tag' => $p[8] ) as $tax => $name ) {
		if ( '' === $name ) {
			continue;
		}
		$key = $tax . $name;
		if ( ! isset( $terms[ $key ] ) ) {
			$terms[ $key ] = count( $terms ) + 1;
			$db->exec( "INSERT INTO wp_terms VALUES ({$terms[$key]}, '$name')" );
			$db->exec( "INSERT INTO wp_term_taxonomy VALUES ({$terms[$key]}, {$terms[$key]}, '$tax')" );
		}
		$db->exec( "INSERT INTO wp_term_relationships VALUES ({$p[0]}, {$terms[$key]})" );
	}
}

class Fake_WPDB {
	public $posts = 'wp_posts', $term_relationships = 'wp_term_relationships', $term_taxonomy = 'wp_term_taxonomy', $terms = 'wp_terms', $prefix = 'wp_', $options = 'wp_options';
	private $db;
	public function __construct( $db ) {
		$this->db = $db;
	}
	public function esc_like( $s ) {
		return addcslashes( $s, '_%\\' );
	}
	public function prepare( $sql, $args ) {
		$i = 0;
		return preg_replace_callback( '/%%|%[sdf]/', function ( $m ) use ( &$i, $args ) {
			if ( '%%' === $m[0] ) {
				return '%';
			}
			$v = $args[ $i++ ];
			return '%s' === $m[0] ? $this->db->quote( (string) $v ) : ( '%d' === $m[0] ? (int) $v : (float) $v );
		}, $sql );
	}
	public function get_var() {
		return null; // No pages in the made-up shop.
	}
	public function get_results( $sql ) {
		$r = $this->db->query( str_replace( 'HAVING s > 0', 'GROUP BY p.ID HAVING s > 0', $sql ) ); // Older SQLite wants GROUP BY before HAVING; MySQL does not.
		if ( ! $r ) {
			throw new Exception( 'SQL: ' . implode( ' ', $this->db->errorInfo() ) . "\n" . $sql );
		}
		return $r->fetchAll( PDO::FETCH_OBJ );
	}
}
$GLOBALS['wpdb'] = new Fake_WPDB( $db );

class Fake_Product {
	public $p;
	public function __construct( $p ) {
		$this->p = $p;
	}
	public function is_type( $t ) {
		return 'simple' === $t;
	}
	public function get_status() {
		return 'publish';
	}
	public function get_catalog_visibility() {
		return 'visible';
	}
	public function get_name() {
		return $this->p[1];
	}
	public function get_price_html() {
		return 'x';
	}
	public function get_price() {
		return (string) ( $this->p[3] ? $this->p[3] : $this->p[2] );
	}
	public function get_regular_price() {
		return (string) $this->p[2];
	}
	public function is_on_sale() {
		return $this->p[3] > 0;
	}
	public function is_in_stock() {
		return 'instock' === $this->p[5];
	}
	public function is_purchasable() {
		return true;
	}
	public function get_image_id() {
		return 0;
	}
	public function get_short_description() {
		return $this->p[6];
	}
	public function get_description() {
		return '';
	}
	public function get_total_sales() {
		return $this->p[4];
	}
	public function get_average_rating() {
		return 0;
	}
	public function get_rating_count() {
		return 0;
	}
	public function get_upsell_ids() {
		return array();
	}
}
function fake_p( $id ) {
	foreach ( $GLOBALS['P'] as $p ) {
		if ( (int) $id === $p[0] ) {
			return $p;
		}
	}
	return null;
}
function wc_get_product( $id ) {
	$p = fake_p( $id );
	return $p ? new Fake_Product( $p ) : null;
}
function get_the_title( $id ) {
	return fake_p( $id )[1];
}
function wp_get_post_terms( $id, $tax ) {
	$p = fake_p( $id );
	$n = 'product_cat' === $tax ? $p[7] : $p[8];
	return '' === $n ? array() : array( $n );
}
function post_password_required() {
	return false;
}
function strip_shortcodes( $s ) {
	return $s;
}
function wp_strip_all_tags( $s ) {
	return strip_tags( $s );
}
function get_permalink( $id ) {
	return 'http://127.0.0.1/p/' . $id;
}
function wp_get_attachment_image_url() {
	return '';
}
function wc_get_price_to_display( $p, $a = array() ) {
	return isset( $a['price'] ) ? $a['price'] : $p->get_price();
}
function apply_filters( $tag, $v ) {
	return $v;
}
function get_option( $k, $d = false ) {
	return $d;
}
function wc_get_product_visibility_term_ids() {
	return array( 'exclude-from-search' => 9999 );
}
function wc_get_product_ids_on_sale() {
	return array_map( function ( $p ) {
		return $p[0];
	}, array_filter( $GLOBALS['P'], function ( $p ) {
		return $p[3] > 0;
	} ) );
}
function wc_get_related_products() {
	return array();
}
function home_url( $p = '' ) {
	return 'http://127.0.0.1' . $p;
}
function add_query_arg( $a, $u ) {
	return $u . '?' . http_build_query( $a );
}
function wc_get_page_permalink( $p ) {
	return 'http://127.0.0.1/' . $p;
}
function wc_get_cart_url() {
	return 'http://127.0.0.1/cart';
}
function wc_get_checkout_url() {
	return 'http://127.0.0.1/checkout';
}
function get_bloginfo() {
	return 'Demo Shop';
}
function get_page_by_path() {
	return null;
}
function get_posts() {
	return array();
}
function wp_rand( $a, $b ) {
	return $a;
}
function sanitize_text_field( $s ) {
	return trim( $s );
}

require $inc . '/class-rar-ai-bot-answers.php';
require $inc . '/class-rar-ai-talk.php';
require $inc . '/class-rar-ai-shop-sense.php';
require $inc . '/class-rar-ai-shop-answers.php';
require $inc . '/class-rar-ai-parent.php';
require $inc . '/class-rar-ai-shop.php';

/* ---------- the little of WordPress's REST layer that RAR_AI_Shop::ask uses ---------- */
class WP_REST_Request implements ArrayAccess {
	private $p;
	public function __construct( array $p ) {
		$this->p = $p + array( 'lang' => 'bn', 'product' => 0, 'seen' => array(), 'last' => '', 'shown' => array(), 'turns' => array() );
	}
	public function offsetExists( $k ): bool {
		return isset( $this->p[ $k ] );
	}
	#[\ReturnTypeWillChange]
	public function offsetGet( $k ) {
		return $this->p[ $k ];
	}
	public function offsetSet( $k, $v ): void {
		$this->p[ $k ] = $v;
	}
	public function offsetUnset( $k ): void {
		unset( $this->p[ $k ] );
	}
}
class WP_REST_Response {
	public $data;
	public function __construct( $d ) {
		$this->data = $d;
	}
	public function header() {
	}
}
class WP_Error {
	public $code;
	public function __construct( $c ) {
		$this->code = $c;
	}
}
function sanitize_textarea_field( $s ) {
	return trim( $s );
}
function get_transient() {
	return 0;
}
function set_transient() {
	return true;
}
function wp_hash( $s ) {
	return md5( $s );
}
function wp_unslash( $s ) {
	return $s;
}
function wp_json_encode( $v ) {
	return json_encode( $v, JSON_UNESCAPED_UNICODE );
}
function is_wp_error( $v ) {
	return $v instanceof WP_Error;
}
$GLOBALS['sent']  = array();
$GLOBALS['reply'] = null;
function wp_remote_post( $url, $args ) {
	$GLOBALS['sent'][] = array( 'url' => $url, 'args' => $args, 'body' => json_decode( $args['body'], true ) );
	return call_user_func( $GLOBALS['reply'], $args );
}
function wp_remote_retrieve_response_code( $r ) {
	return $r['code'];
}
function wp_remote_retrieve_body( $r ) {
	return $r['body'];
}

/* ---------- a chat, as the browser keeps it ---------- */
$fails = 0;
function ok( $c, $m, $x = '' ) {
	global $fails;
	echo ( $c ? 'ok   ' : 'FAIL ' ) . $m . ( $c ? '' : ' ' . json_encode( $x, JSON_UNESCAPED_UNICODE ) ) . "\n";
	$fails += $c ? 0 : 1;
}
class Chat {
	public $msgs = array();
	public function ask( $text, $product = 0 ) {
		$last  = null;
		$about = '';
		foreach ( array_reverse( $this->msgs ) as $m ) {
			if ( ! $last && ! empty( $m['cards'] ) ) {
				$last = $m;
			}
			if ( '' === $about && ! empty( $m['about'] ) ) {
				$about = $m['about'];
			}
		}
		$shown = array();
		foreach ( $this->msgs as $m ) {
			foreach ( $m['cards'] as $c ) {
				$shown[] = $c['id'];
			}
		}
		$seen = $last ? array_slice( array_column( $last['cards'], 'id' ), 0, RAR_AI_Shop_Answers::MAX ) : array();
		$a    = new RAR_AI_Shop_Answers( $product, $seen, 'bn', $about, array_values( array_unique( $shown ) ) );
		$r    = $a->answer( $text );
		$this->msgs[] = $r;
		return $r;
	}
}
$ids  = function ( $r ) {
	return array_column( $r['cards'], 'id' );
};
$name = function ( $id ) {
	return fake_p( $id )[1];
};

// The four questions from the owner's screenshots of 2026-12-25, on made-up products.
$c = new Chat();
$r = $c->ask( 'আমি long lasting fresh type কিছু perfume খুঁজছি' );
ok( count( $r['cards'] ) >= 2, 'long lasting fresh perfume: shows products, not only a general answer', $r );
ok( 103 === $ids( $r )[0], 'long lasting fresh: the fresh EDP comes first', array( $ids( $r ), $r['t'] ) );
ok( ! in_array( 105, array_slice( $ids( $r ), 0, 2 ), true ), 'long lasting: a body spray is not near the top', $ids( $r ) );
ok( false !== mb_strpos( $r['t'], 'EDP' ), 'long lasting: says why EDP', $r['t'] );
ok( false !== strpos( (string) $r['about'], '~long' ) && false !== strpos( (string) $r['about'], '~fresh' ), 'the kind of scent goes on to the next question', $r['about'] );

$r = $c->ask( 'এইটার মধ্যে কোনটা বেস্ট হবে?' );
ok( 1 <= count( $r['cards'] ) && 103 === $ids( $r )[0], 'best of these: picks the fresh EDP', array( $ids( $r ), $r['t'] ) );
ok( false !== mb_strpos( $r['t'], 'কারণ' ) && false !== mb_strpos( $r['t'], $name( 103 ) ), 'best of these: names it and gives a reason', $r['t'] );
ok( false !== mb_strpos( $r['t'], 'cart-এ দেব' ), 'best of these: asks whether to put it in the cart', $r['t'] );
ok( empty( $r['auto'] ), 'best of these: nothing goes into the cart yet', $r );

$r = $c->ask( 'আমি একটা নিবো' );
ok( ! empty( $r['auto'] ) && array( 103 ) === $ids( $r ), '"একটা নিবো" after the advice: puts the advised one in the cart', $r );

// "সেই রকম কিছু আছে" goes on with the scent asked for.
$c = new Chat();
$c->ask( 'আমি long lasting fresh type কিছু perfume খুঁজছি' );
$first = $ids( end( $c->msgs ) );
$r     = $c->ask( 'এইখানে কি সেই রকম কিছু আছে?' );
ok( ! array_intersect( $first, $ids( $r ) ), 'সেই রকম: shows other products of that kind, or says that was all', array( $first, $ids( $r ), $r['t'] ) );
ok( false === mb_strpos( $r['t'], 'নামে কিছু পাইনি' ), 'সেই রকম: never "nothing by that name"', $r['t'] );

// "একটা নিবো" after a plain list: advice first, then "হ্যাঁ" adds it.
$c = new Chat();
$r = $c->ask( 'ছেলেদের perfume দেখান' );
ok( count( $r['cards'] ) >= 2, 'men\'s perfume: a list', $r );
$r = $c->ask( 'আমি একটা নিবো' );
ok( empty( $r['auto'] ) && count( $r['cards'] ) >= 2 && false !== mb_strpos( $r['t'], 'বলব' ), '"একটা নিবো" with several shown: advises one and asks', $r );
$top = $ids( $r )[0];
$r   = $c->ask( 'হ্যাঁ' );
ok( ! empty( $r['auto'] ) && array( $top ) === $ids( $r ), '"হ্যাঁ": puts the advised one in the cart', $r );

// "২ নম্বরটা দিন", as the advice says, puts the second one in the cart.
$r = $c->ask( 'ছেলেদের perfume দেখান' );
$second = $ids( $r )[1];
$r = $c->ask( '২ নম্বরটা দিন' );
ok( ! empty( $r['auto'] ) && array( $second ) === $ids( $r ), '"২ নম্বরটা দিন": puts the second one in the cart', $r );

// "একটা নিবো" with nothing shown yet: asks which, and shows a few.
$c = new Chat();
$r = $c->ask( 'আমি একটা নিবো' );
ok( empty( $r['auto'] ) && $r['cards'] && false !== mb_strpos( $r['t'], 'কোনটা নিতে চান' ), '"একটা নিবো" first: asks which one', $r );

// Reasons are true: "% ছাড়" only on a product on sale, "বেশি বিক্রি" only on the best seller of those shown.
$ranked = RAR_AI_Shop_Sense::rank(
	array(
		array( 'id' => 1, 'name' => 'A EDT', 'text' => 'citrus', 'in' => true, 'sales' => 10, 'off' => 0, 'rating' => 0, 'ratings' => 0 ),
		array( 'id' => 2, 'name' => 'B EDP', 'text' => 'woody', 'in' => true, 'sales' => 3, 'off' => 20, 'rating' => 0, 'ratings' => 0 ),
		array( 'id' => 3, 'name' => 'C EDP', 'text' => 'fresh', 'in' => false, 'sales' => 50, 'off' => 0, 'rating' => 0, 'ratings' => 0 ),
	),
	array( 'long' )
);
$by = array_column( $ranked, null, 'id' );
ok( 3 === end( $ranked )['id'], 'out of stock comes last', $ranked );
ok( ! preg_grep( '/ছাড়/u', $by[1]['bn'] ) && preg_grep( '/20% ছাড়/u', $by[2]['bn'] ), 'discount only where there is one', $by );
ok( ! preg_grep( '/EDP/u', $by[1]['bn'] ) && preg_grep( '/EDP/u', $by[2]['bn'] ), 'EDP reason only on an EDP', $by );
ok( array( 'perfume', array( 'long', 'fresh' ), array( 'cart' ) ) === RAR_AI_Shop_Sense::unpack( RAR_AI_Shop_Sense::pack( 'perfume', array( 'long', 'fresh' ), array( 'cart' ) ) ), 'markers go and come back', '' );

// Old questions still behave.
$c = new Chat();
$r = $c->ask( 'perfume কতক্ষণ থাকে?' );
ok( ! $r['cards'] && false !== mb_strpos( $r['t'], 'ঘণ্টা' ), '"কতক্ষণ থাকে" stays a knowledge answer', $r );
$r = $c->ask( '1500 টাকার মধ্যে perfume' );
ok( $r['cards'] && max( array_map( function ( $id ) {
	$p = fake_p( $id );
	return $p[3] ? $p[3] : $p[2];
}, $ids( $r ) ) ) <= 1500, 'budget search still works', $r );
$r = $c->ask( '1000-এর মধ্যে' );
ok( false === mb_strpos( $r['t'], 'বলব' ), '"1000-এর মধ্যে" narrows the search; it is not "which of these"', $r['t'] );

// ---------- RAR-AI, the parent, when the rules find nothing (T163) ----------
$shop = function ( array $p ) {
	return RAR_AI_Shop::ask( new WP_REST_Request( $p ) )->data;
};
$miss = 'আমার বউয়ের জন্মদিনে কী দিলে খুশি হবে?';
$r    = $shop( array( 'text' => 'plover zanzibar quokka' ) );
ok( empty( $GLOBALS['sent'] ) && empty( $r['ai'] ), 'not set up: nothing goes to RAR-AI', $r );

define( 'RAR_AI_PARENT_URL', 'https://rar-ai.example.workers.dev' );
define( 'RAR_AI_PARENT_ID', 'synthetic-id.access' );
define( 'RAR_AI_PARENT_SECRET', 'synthetic-secret' );
$GLOBALS['reply'] = function () {
	return array( 'code' => 200, 'body' => json_encode( array( 'data' => array( 'answer' => 'Rose EDT ভালো gift হবে।', 'notes' => array(), 'model' => 'x', 'picks' => array( 104, 999, 106 ) ) ) ) );
};
$r = $shop( array( 'text' => 'plover zanzibar quokka', 'turns' => array( array( 'who' => 'user', 'text' => 'আমার নম্বর 01712345678' ), array( 'who' => 'bot', 'text' => 'ঠিক আছে' ), array( 'who' => 'user', 'text' => 'gift চাই' ) ) ) );
$b = end( $GLOBALS['sent'] )['body'];
ok( ! empty( $r['ai'] ) && 'Rose EDT ভালো gift হবে।' === $r['t'], 'a question the rules miss gets RAR-AI\'s answer', $r );
ok( array( 104, 106 ) === array_column( $r['cards'], 'id' ), 'its picks become cards only for products that were sent', array_column( $r['cards'], 'id' ) );
ok( 'customer' === $b['role'] && 'https://rar-ai.example.workers.dev/api/v1/children/ask' === end( $GLOBALS['sent'] )['url'], 'asked as a customer, at the fixed path', $b );
ok( 'synthetic-id.access' === end( $GLOBALS['sent'] )['args']['headers']['CF-Access-Client-Id'] && empty( end( $GLOBALS['sent'] )['args']['headers']['Origin'] ), 'with the service token and no Origin', '' );
ok( 2 === count( $b['turns'] ) && false === strpos( json_encode( $b['turns'] ), '0171' ), 'a chat line with a phone number is left out', $b['turns'] );
$facts = json_encode( $b['facts'], JSON_UNESCAPED_UNICODE );
ok( false !== strpos( $facts, 'Demo Breeze Eau de Parfum' ) && false !== strpos( $facts, 'in stock' ), 'facts hold public product lines', $facts );
ok( ! preg_match( '/\b(40|60|80|25)\b sold|total_sales|sales|stock_quantity|cost/i', $facts ), 'facts hold no sales figures, stock counts or costs', $facts );
ok( count( $b['facts'] ) <= 20 && mb_strlen( $facts ) < 7000, 'facts stay within RAR-AI\'s limits', count( $b['facts'] ) );

$n = count( $GLOBALS['sent'] );
$r = $shop( array( 'text' => 'plover quokka demo@example.com' ) );
ok( count( $GLOBALS['sent'] ) === $n, 'a question with an email address never goes to RAR-AI', $r );
$r = $shop( array( 'text' => '1500 টাকার মধ্যে perfume' ) );
ok( count( $GLOBALS['sent'] ) === $n && empty( $r['ai'] ), 'a question the rules answer does not go to RAR-AI', $r );

$GLOBALS['reply'] = function () {
	return array( 'code' => 429, 'body' => '{"error":{"code":"LOCAL_QUOTA"}}' );
};
$r = $shop( array( 'text' => 'plover zanzibar quokka' ) );
ok( empty( $r['ai'] ) && false !== mb_strpos( $r['t'], 'বুঝতে পারিনি' ), 'over the cap or failing: the rules\' answer stands', $r );
$calls             = 0;
$GLOBALS['reply'] = function () use ( &$calls ) {
	return ++$calls < 2 ? array( 'code' => 409, 'body' => '' ) : array( 'code' => 200, 'body' => '{"data":{"answer":"ঠিক আছে","picks":[]}}' );
};
$r = $shop( array( 'text' => 'plover zanzibar quokka' ) );
ok( 2 === $calls && 'ঠিক আছে' === $r['t'], 'busy once (the owner\'s own chat): asks once more', array( $calls, $r ) );

echo $fails ? "\n$fails failed\n" : "\nall good\n";
exit( $fails ? 1 : 0 );
