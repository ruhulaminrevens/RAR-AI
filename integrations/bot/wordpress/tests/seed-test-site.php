<?php
/**
 * Fills a throwaway local WordPress + WooCommerce with made-up staff, products and orders for rar-ai-bot.test.js.
 * Usage: WP_LOAD=/path/to/wp-load.php php tests/seed-test-site.php
 * Add the word "shop" for the extra products, delivery, payment and pages that rar-ai-shop-bot.test.js needs; without it they are removed.
 * Refuses to run anywhere but on 127.0.0.1 / localhost.
 */
if ( 'cli' !== PHP_SAPI ) {
	exit;
}
$_SERVER['HTTP_HOST'] = '127.0.0.1';
require getenv( 'WP_LOAD' );
if ( ! in_array( wp_parse_url( get_option( 'siteurl' ), PHP_URL_HOST ), array( '127.0.0.1', 'localhost' ), true ) ) {
	fwrite( STDERR, "Not a local test site. Nothing was changed.\n" );
	exit( 1 );
}
global $wpdb;
add_filter( 'pre_wp_mail', '__return_true' );
wp_set_current_user( 1 );
foreach ( wc_get_products( array( 'limit' => -1, 'status' => 'any' ) ) as $p ) {
	$p->delete( true );
}
foreach ( wc_get_orders( array( 'limit' => -1, 'type' => 'shop_order' ) ) as $o ) {
	$o->delete( true );
}
RAR_AI_Bot_Store::maybe_install();
$wpdb->query( 'TRUNCATE ' . RAR_AI_Bot_Store::table() );
delete_metadata( 'user', 0, 'rar_ai_bot_hello', '', true );
delete_metadata( 'user', 0, 'rar_ai_bot_lang', '', true );
foreach ( array( array( 'ruhul', 'Ruhul', 'administrator' ), array( 'foysal', 'Foysal', 'shop_manager' ), array( 'karim', 'Karim', 'shop_manager' ), array( 'editor1', 'Editor', 'editor' ), array( 'buyer', 'Buyer', 'customer' ) ) as $u ) {
	$old = get_user_by( 'login', $u[0] );
	wp_insert_user( array_filter( array( 'ID' => $old ? $old->ID : 0, 'user_login' => $u[0], 'user_pass' => $old ? wp_hash_password( 'pass' ) : 'pass', 'user_email' => $u[0] . '@example.test', 'display_name' => $u[1], 'role' => $u[2] ) ) );
}
$ids = array();
foreach ( array( array( 'Demo Body Spray A 150ml', 42, 350, 1, 'A-150' ), array( 'Demo Perfume B 50ml', 2, 890, 1, 'B-50' ), array( 'Demo Body Spray C 200ml', 0, 420, 1, 'C-200' ), array( 'Demo Attar D 12ml', 18, 250, 0, 'D-12' ), array( 'Demo Perfume E 100ml', 1, 1250, 0, 'E-100' ), array( 'Demo Gift Box F', 25, 1600, 1, 'F-1' ) ) as $d ) {
	$p = new WC_Product_Simple();
	$p->set_name( $d[0] );
	$p->set_regular_price( $d[2] );
	$p->set_manage_stock( true );
	$p->set_stock_quantity( $d[1] );
	$p->set_sku( $d[4] );
	$p->set_description( $d[3] ? 'Demo description for ' . $d[0] . '.' : '' );
	$ids[] = $p->save();
}
foreach ( array( array( 0, 2, 'processing', 0 ), array( 5, 1, 'completed', 0 ), array( 3, 1, 'cancelled', 0 ), array( 0, 3, 'completed', -1 ), array( 3, 1, 'on-hold', -2 ) ) as $d ) {
	$o = wc_create_order();
	$o->add_product( wc_get_product( $ids[ $d[0] ] ), $d[1] );
	$o->set_billing_first_name( 'SecretBuyer' );
	$o->set_billing_phone( '01700000000' );
	$o->calculate_totals();
	$o->set_status( $d[2] );
	$o->set_date_created( time() + $d[3] * DAY_IN_SECONDS );
	$last = $o->save();
	$first = isset( $first ) ? $first : $last;
}
foreach ( array( 2, 1, 0, 18, 42, 25 ) as $i => $q ) { // Orders above took some stock; set the figures the test expects.
	wc_update_product_stock( $ids[ array( 1, 4, 2, 3, 0, 5 )[ $i ] ], $q );
}

/* ---------- shoppers' bot ---------- */
$shop = isset( $argv[1] ) && 'shop' === $argv[1];
update_option( 'rar_ai_shop_on', $shop ? 'yes' : 'no' );
foreach ( get_posts( array( 'post_type' => 'page', 'numberposts' => -1, 'meta_key' => '_rar_seed' ) ) as $p ) {
	wp_delete_post( $p->ID, true );
}
foreach ( WC_Shipping_Zones::get_zones() as $z ) {
	WC_Shipping_Zones::delete_zone( $z['id'] );
}
$more = array();
if ( $shop ) {
	$cat = array();
	foreach ( array( 'Perfume', 'Body Spray', 'Attar', 'Gift' ) as $c ) {
		$x         = term_exists( $c, 'product_cat' );
		$x         = $x ? $x : wp_insert_term( $c, 'product_cat' );
		$cat[ $c ] = (int) $x['term_id'];
	}
	foreach ( array( 'Body Spray', 'Perfume', 'Body Spray', 'Attar', 'Perfume', 'Gift' ) as $i => $c ) {
		wp_set_object_terms( $ids[ $i ], $cat[ $c ], 'product_cat' );
	}
	$p = wc_get_product( $ids[1] ); // On sale: 890, now 750.
	$p->set_sale_price( 750 );
	$p->set_short_description( 'A made-up scent for tests.' );
	$p->update_meta_data( '_wc_cog_cost', '333' );
	$p->save();
	foreach ( array( array( 'hidden', 'Demo Perfume SECRETHIDDEN' ), array( 'draft', 'Demo Perfume SECRETDRAFT' ), array( 'private', 'Demo Perfume SECRETPRIVATE' ), array( 'locked', 'Demo Perfume SECRETLOCKED' ) ) as $d ) {
		$p = new WC_Product_Simple();
		$p->set_name( $d[1] );
		$p->set_regular_price( 100 );
		$p->set_status( in_array( $d[0], array( 'draft', 'private' ), true ) ? $d[0] : 'publish' );
		$p->set_catalog_visibility( 'hidden' === $d[0] ? 'hidden' : 'visible' );
		$p->set_category_ids( array( $cat['Perfume'] ) );
		$more[ $d[0] ] = $p->save();
	}
	wp_update_post( array( 'ID' => $more['locked'], 'post_password' => 'x' ) );
	// Brand categories and men's/women's names, as nabiad.com lists them (made-up products, outside the other tests' price ranges).
	foreach ( array( array( 'men', 'Demo Jaguar For Men EDT 100ml', 2050, 'Jaguar' ), array( 'women', 'Demo JPD Tant Mieux EDT Women 100ml', 1240, 'Jean Paul Dupont' ) ) as $d ) {
		$x = term_exists( $d[3], 'product_cat' );
		$x = $x ? $x : wp_insert_term( $d[3], 'product_cat' );
		$p = new WC_Product_Simple();
		$p->set_name( $d[1] );
		$p->set_regular_price( $d[2] );
		$p->set_category_ids( array( (int) $x['term_id'] ) );
		$more[ $d[0] ] = $p->save();
	}
	$a = new WC_Product_Attribute();
	$a->set_name( 'Size' );
	$a->set_options( array( '30ml', '60ml' ) );
	$a->set_visible( true );
	$a->set_variation( true );
	$p = new WC_Product_Variable();
	$p->set_name( 'Demo Roll On G' );
	$p->set_attributes( array( $a ) );
	$more['variable'] = $p->save();
	foreach ( array( '30ml' => 150, '60ml' => 260 ) as $size => $price ) {
		$v = new WC_Product_Variation();
		$v->set_parent_id( $more['variable'] );
		$v->set_attributes( array( 'size' => $size ) );
		$v->set_regular_price( $price );
		$v->save();
	}
	WC_Product_Variable::sync( $more['variable'] );
	$z = new WC_Shipping_Zone();
	$z->set_zone_name( 'Dhaka' );
	$z->add_location( 'BD:BD-13', 'state' );
	$z->save();
	$i = $z->add_shipping_method( 'flat_rate' );
	update_option( "woocommerce_flat_rate_{$i}_settings", array( 'title' => 'Home delivery', 'tax_status' => 'none', 'cost' => '60' ) );
	update_option( 'woocommerce_cod_settings', array( 'enabled' => 'yes', 'title' => 'Cash on delivery' ) );
	wp_update_post( array( 'ID' => wc_get_page_id( 'checkout' ), 'post_content' => '[woocommerce_checkout]' ) ); // nabiad.com uses the classic checkout.
	foreach ( array( 'Contact us', 'Return policy' ) as $n ) {
		wp_insert_post( array( 'post_type' => 'page', 'post_status' => 'publish', 'post_title' => $n, 'meta_input' => array( '_rar_seed' => 1 ) ) );
	}
	delete_transient( 'wc_products_onsale' );
}
echo wp_json_encode( array( 'products' => $ids, 'order' => $first, 'more' => $more ) ), "\n";
