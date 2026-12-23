<?php
/**
 * Chat history. One table; every read and write is limited to the signed-in user's own rows.
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Bot_Store {

	const SCHEMA = '1';
	const KEEP   = 200; // Messages kept per user.

	public static function table() {
		global $wpdb;
		return $wpdb->prefix . 'rar_ai_bot_log';
	}

	/** Runs on activation and again after an update that did not fire the activation hook. */
	public static function maybe_install() {
		if ( self::SCHEMA === get_option( 'rar_ai_bot_schema' ) ) {
			return;
		}
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta(
			'CREATE TABLE ' . self::table() . " (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			user_id bigint(20) unsigned NOT NULL,
			who varchar(4) NOT NULL,
			voice tinyint(1) NOT NULL DEFAULT 0,
			body text NOT NULL,
			state varchar(8) NOT NULL DEFAULT '',
			meta longtext NULL,
			created_gmt datetime NOT NULL,
			PRIMARY KEY  (id),
			KEY user_id (user_id,id)
			) " . $wpdb->get_charset_collate() . ';'
		);
		update_option( 'rar_ai_bot_schema', self::SCHEMA, true );
	}

	/** @return array The stored row, ready for the browser. */
	public static function add( $who, $body, $voice = false, array $meta = array(), $state = '' ) {
		global $wpdb;
		$user = get_current_user_id();
		$wpdb->insert(
			self::table(),
			array(
				'user_id'     => $user,
				'who'         => $who,
				'voice'       => $voice ? 1 : 0,
				'body'        => $body,
				'state'       => $state,
				'meta'        => wp_json_encode( $meta ),
				'created_gmt' => current_time( 'mysql', true ),
			),
			array( '%d', '%s', '%d', '%s', '%s', '%s', '%s' )
		);
		$id  = (int) $wpdb->insert_id;
		$old = $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . self::table() . ' WHERE user_id = %d ORDER BY id DESC LIMIT 1 OFFSET %d', $user, self::KEEP ) );
		if ( $old ) {
			$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . self::table() . ' WHERE user_id = %d AND id <= %d', $user, $old ) );
		}
		return self::view( self::get( $id ) );
	}

	/** A row of the signed-in user, or null. Another user's id gives null. */
	public static function get( $id ) {
		global $wpdb;
		return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . self::table() . ' WHERE id = %d AND user_id = %d', $id, get_current_user_id() ), ARRAY_A );
	}

	public static function recent( $limit = 60 ) {
		global $wpdb;
		$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM ' . self::table() . ' WHERE user_id = %d ORDER BY id DESC LIMIT %d', get_current_user_id(), $limit ), ARRAY_A );
		return array_map( array( __CLASS__, 'view' ), array_reverse( $rows ) );
	}

	/** Moves a draft from one state to another. Only one caller can win, so a double press saves once. */
	public static function claim( $id, $from, $to ) {
		global $wpdb;
		return 1 === $wpdb->query( $wpdb->prepare( 'UPDATE ' . self::table() . ' SET state = %s WHERE id = %d AND user_id = %d AND state = %s', $to, $id, get_current_user_id(), $from ) );
	}

	public static function set_meta( $id, array $meta ) {
		global $wpdb;
		$wpdb->update( self::table(), array( 'meta' => wp_json_encode( $meta ) ), array( 'id' => $id, 'user_id' => get_current_user_id() ), array( '%s' ), array( '%d', '%d' ) );
	}

	public static function clear() {
		global $wpdb;
		$wpdb->delete( self::table(), array( 'user_id' => get_current_user_id() ), array( '%d' ) );
	}

	public static function delete_user( $user_id ) {
		global $wpdb;
		$wpdb->delete( self::table(), array( 'user_id' => $user_id ), array( '%d' ) );
	}

	/** What the browser may see: no saved copy of an old description. */
	public static function view( $row ) {
		$meta = json_decode( (string) $row['meta'], true );
		return array(
			'id'    => (int) $row['id'],
			'me'    => 'me' === $row['who'],
			'v'     => (bool) $row['voice'],
			't'     => $row['body'],
			'state' => $row['state'],
			'src'   => isset( $meta['src'] ) ? $meta['src'] : '',
			'link'  => isset( $meta['link'] ) ? $meta['link'] : null,
			'product' => isset( $meta['draft']['product'] ) ? (int) $meta['draft']['product'] : 0,
			'at'    => mysql_to_rfc3339( $row['created_gmt'] ) . 'Z',
		);
	}
}
