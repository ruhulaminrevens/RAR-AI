<?php
/**
 * RAR-AI, the parent of the site bots (T163, ADR18). When the shop bot's own rules cannot answer, this asks
 * RAR-AI from the site's server, never from the page: the question, the last few lines of the chat and what
 * the shop shows to everyone about the products that may fit. RAR-AI answers with the owner's paid Gemini
 * key (no training on the text) and stops at the owner's monthly cap; then the rules' answer stands.
 *
 * The staff bot does the same (T164) with figures that the signed-in person's role may see, through its own
 * service token, so that RAR-AI treats it as a staff child and never as the public shop.
 *
 * Set up in wp-config.php, never in the database or a page (the secret must not be readable by a plugin page):
 *   define( 'RAR_AI_PARENT_URL', 'https://rar-ai.<subdomain>.workers.dev' );
 *   define( 'RAR_AI_PARENT_ID', '<Cloudflare Access service token Client ID of the shop child>' );
 *   define( 'RAR_AI_PARENT_SECRET', '<its Client Secret>' );
 *   define( 'RAR_AI_PARENT_STAFF_ID', '<Client ID of the staff child>' );      // optional: the staff bot
 *   define( 'RAR_AI_PARENT_STAFF_SECRET', '<its Client Secret>' );
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Parent {

	const PATH    = '/api/v1/children/ask';
	const TIMEOUT = 25; // RAR-AI gives the model 20 seconds.

	/** @return string[] [ Client ID, Client Secret ] of the shop or the staff child, or empty strings. */
	private static function token( $who ) {
		$id  = 'staff' === $who ? 'RAR_AI_PARENT_STAFF_ID' : 'RAR_AI_PARENT_ID';
		$key = 'staff' === $who ? 'RAR_AI_PARENT_STAFF_SECRET' : 'RAR_AI_PARENT_SECRET';
		return array( defined( $id ) ? (string) constant( $id ) : '', defined( $key ) ? (string) constant( $key ) : '' );
	}

	/** The address is https and that child's token is set ($who: shop or staff). */
	public static function ready( $who = 'shop' ) {
		list( $id, $key ) = self::token( $who );
		return defined( 'RAR_AI_PARENT_URL' ) && '' !== $id && '' !== $key && 0 === strpos( (string) RAR_AI_PARENT_URL, 'https://' );
	}

	/** An email address or a phone-like run of digits: such a line never leaves the site. */
	public static function personal( $text ) {
		$d = strtr( (string) $text, array( '০' => '0', '১' => '1', '২' => '2', '৩' => '3', '৪' => '4', '৫' => '5', '৬' => '6', '৭' => '7', '৮' => '8', '৯' => '9' ) );
		return 1 === preg_match( '/[^\s@]+@[^\s@]+\.[^\s@]+/u', $d ) || 1 === preg_match( '/\d(?:[\s.()-]?\d){7,}/u', $d );
	}

	/**
	 * One question to RAR-AI. Null on anything but an answer: not set up, refused, busy, over the cap, slow or offline.
	 *
	 * @param array[] $turns [ who: user|bot, text ], oldest first.
	 * @param array[] $facts [ id?: int, text ].
	 * @param string  $who   shop or staff: whose service token to use.
	 * @return array|null { text, picks: int[] }
	 */
	public static function ask( $question, $lang, $role, array $turns, array $facts, $who = 'shop' ) {
		if ( ! self::ready( $who ) || self::personal( $question ) ) {
			return null;
		}
		list( $client, $secret ) = self::token( $who );
		$body = array(
			'question' => mb_substr( $question, 0, 500 ),
			'lang'     => 'en' === $lang ? 'en' : 'bn',
			'role'     => $role,
		);
		$turns = array_values( array_filter( $turns, static function ( $t ) {
			return 'user' !== $t['who'] || ! self::personal( $t['text'] );
		} ) );
		if ( $turns ) {
			$body['turns'] = array_slice( $turns, -6 );
		}
		if ( $facts ) {
			$body['facts'] = array_slice( $facts, 0, 20 );
		}
		$args = array(
			'timeout'     => self::TIMEOUT,
			'redirection' => 0,
			'headers'     => array(
				'Content-Type'            => 'application/json',
				'CF-Access-Client-Id'     => $client,
				'CF-Access-Client-Secret' => $secret,
			),
			'body'        => wp_json_encode( $body ),
		);
		$url = rtrim( (string) RAR_AI_PARENT_URL, '/' ) . self::PATH;
		for ( $try = 0; $try < 2; $try++ ) {
			$res  = wp_remote_post( $url, $args );
			$code = is_wp_error( $res ) ? 0 : (int) wp_remote_retrieve_response_code( $res );
			if ( 409 === $code && 0 === $try ) { // The owner's own chat holds RAR-AI for a moment.
				usleep( 1500000 );
				continue;
			}
			break;
		}
		if ( 200 !== $code ) {
			return null;
		}
		$json = json_decode( (string) wp_remote_retrieve_body( $res ), true );
		$data = is_array( $json ) && isset( $json['data'] ) && is_array( $json['data'] ) ? $json['data'] : array();
		if ( empty( $data['answer'] ) || ! is_string( $data['answer'] ) ) {
			return null;
		}
		return array(
			'text'  => trim( wp_strip_all_tags( $data['answer'] ) ),
			'picks' => isset( $data['picks'] ) && is_array( $data['picks'] ) ? array_values( array_filter( array_map( 'intval', $data['picks'] ) ) ) : array(),
		);
	}
}
