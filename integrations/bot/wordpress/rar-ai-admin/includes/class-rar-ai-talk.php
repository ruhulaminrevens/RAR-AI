<?php
/**
 * What both bots know besides the shop's own data: romanized Bangla ("kivabe" = "কীভাবে"), common misspellings, how-to answers, small talk and sums.
 * The words and answers are in talk-shop.php and talk-staff.php, built from integrations/bot/talk in the RAR-AI repository. The same logic
 * is in finance/rarbot-talk.js there: change both together. An administrator can add answers under Tools > RAR-AI; those come first.
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Talk {

	const OPTION = 'rar_ai_bot_taught'; // array( 'shop' => text, 'staff' => text ), one "words = answer" per line.
	const FIGURE = '(^| )(কত|কতো|কয়টা|koto|how (much|many))( |$)';

	/** @var array */
	private $d;
	/** @var string shop | staff */
	private $bot;
	private $keep;
	private $eng;
	private $exact = array();
	private $loose = array();
	private $ends;

	public function __construct( $bot ) {
		$this->bot  = 'shop' === $bot ? 'shop' : 'staff';
		$this->d    = (array) require __DIR__ . '/talk-' . $this->bot . '.php';
		$w          = $this->d['words'];
		$this->keep = array_flip( explode( ' ', $w['keep'] ) );
		$this->eng  = array_flip( explode( ' ', $w['english'] ) );
		foreach ( $w['bn'] as $bn => $l ) {
			foreach ( explode( ' ', $l ) as $r ) {
				$this->exact += array( $r => RAR_AI_Bot_Answers::nc( $bn ) );
			}
		}
		foreach ( $this->exact as $r => $bn ) {
			if ( strlen( $r ) > 3 ) {
				$this->loose += array( $this->fold( $r ) => $bn );
			}
		}
		$this->ends = $w['ends'];
		uksort( $this->ends, static function ( $a, $b ) {
			return strlen( $b ) - strlen( $a );
		} );
	}

	private static function has( $q, $pattern ) {
		return RAR_AI_Bot_Answers::has( $q, $pattern );
	}

	/* ---------- romanized Bangla ---------- */

	private function fold( $w ) {
		foreach ( $this->d['words']['fold'] as $x ) {
			$w = str_replace( $x[0], $x[1], $w );
		}
		return preg_replace( '/(.)\1+/u', '$1', $w );
	}

	/** One letter wrong, missing, extra or swapped with its neighbour. */
	public static function near( $a, $b ) {
		$a = preg_split( '//u', $a, -1, PREG_SPLIT_NO_EMPTY );
		$b = preg_split( '//u', $b, -1, PREG_SPLIT_NO_EMPTY );
		if ( ! $a || ! $b || abs( count( $a ) - count( $b ) ) > 1 || $a[0] !== $b[0] ) {
			return false;
		}
		$i = 0;
		while ( isset( $a[ $i ], $b[ $i ] ) && $a[ $i ] === $b[ $i ] ) {
			++$i;
		}
		$x = array_slice( $a, $i );
		$y = array_slice( $b, $i );
		return array_slice( $x, 1 ) === $y || $x === array_slice( $y, 1 ) || array_slice( $x, 1 ) === array_slice( $y, 1 )
			|| ( isset( $x[1], $y[1] ) && $x[0] === $y[1] && $x[1] === $y[0] && array_slice( $x, 2 ) === array_slice( $y, 2 ) );
	}

	/** "ajker order koyta" to "আজকের order কয়টা"; words it does not know stay as they are. */
	public function norm( $s ) {
		preg_match_all( '/[a-z]+/', strtolower( $s ), $m );
		if ( ! $m[0] ) {
			return $s;
		}
		$hits = 0;
		$en   = 0;
		foreach ( $m[0] as $w ) {
			$en   += isset( $this->eng[ $w ] ) ? 1 : 0;
			$hits += isset( $this->exact[ $w ] ) && ! isset( $this->eng[ $w ] ) && ! isset( $this->keep[ $w ] ) ? 1 : 0;
		}
		$bangla = $hits > $en || preg_match( '/[\x{0985}-\x{09B9}]/u', $s );
		return preg_replace_callback( '/[a-z]+/i', function ( $x ) use ( $bangla ) {
			$w = strtolower( $x[0] );
			if ( isset( $this->keep[ $w ] ) || isset( $this->eng[ $w ] ) ) {
				return $x[0];
			}
			if ( $bangla ) {
				if ( isset( $this->exact[ $w ] ) ) {
					return $this->exact[ $w ];
				}
				foreach ( $this->ends as $e => $bn ) {
					$stem = substr( $w, 0, -strlen( $e ) );
					if ( strlen( $stem ) > 2 && substr( $w, -strlen( $e ) ) === $e ) {
						if ( isset( $this->keep[ $stem ] ) ) {
							return $stem . ' ' . $bn;
						}
						if ( isset( $this->exact[ $stem ] ) ) {
							return $this->exact[ $stem ] . $bn;
						}
					}
				}
				$f = $this->fold( $w );
				if ( strlen( $w ) > 3 && isset( $this->loose[ $f ] ) ) {
					return $this->loose[ $f ];
				}
			}
			if ( strlen( $w ) > 5 ) {
				foreach ( $this->keep as $k => $i ) {
					if ( strlen( $k ) > 5 && self::near( $w, $k ) ) {
						return $k;
					}
				}
			}
			return $x[0];
		}, $s );
	}

	/** "assalamu alaikum vai, dam koto": what follows the greeting is the question. */
	public function lead( $q ) {
		$x = preg_replace( '/^((' . $this->d['words']['lead'] . ') )+(?=\S+ \S)/iu', '', $q );
		return false !== strpos( $x, ' ' ) ? $x : $q;
	}

	/** Two questions it can answer on the same subject. */
	public function hint( $q, $n ) {
		foreach ( $this->d['hints'] as $h ) {
			if ( self::has( $q, $h[0] ) || self::has( $n, $h[0] ) ) {
				return "\n• " . $h[1] . "\n• " . $h[2];
			}
		}
		return '';
	}

	/* ---------- questions with a ready answer ---------- */

	/**
	 * The entry with the most matching parts, or null.
	 *
	 * @param string $q The cleaned question.
	 * @param string $n The same after norm().
	 * @return array|null [ patterns, Bangla answers, English answer, options ]
	 */
	public function find( $q, $n ) {
		$words  = count( explode( ' ', $n ) );
		$figure = self::has( $q, self::FIGURE ) || self::has( $n, self::FIGURE );
		$best   = null;
		$top    = 0;
		foreach ( $this->d['talk'] as $e ) {
			$o = (array) $e[3];
			if ( count( $e[0] ) <= $top || $words > ( isset( $o['max'] ) ? $o['max'] : 16 ) || ( $figure && ! empty( $o['how'] ) ) || ( isset( $o['not'] ) && ( self::has( $q, $o['not'] ) || self::has( $n, $o['not'] ) ) ) ) {
				continue;
			}
			foreach ( $e[0] as $p ) {
				if ( ! self::has( $q, $p ) && ! self::has( $n, $p ) ) {
					continue 2;
				}
			}
			$best = $e;
			$top  = count( $e[0] );
		}
		return $best;
	}

	/** @param array $fill Values for {name} marks; {n} may be empty (a shopper has no name here). */
	public function say( array $e, $bn, array $fill = array() ) {
		$t = $bn ? $e[1][ wp_rand( 0, count( $e[1] ) - 1 ) ] : $e[2];
		$i = $bn ? 0 : 1;
		$t = str_replace( array( '{who}', '{priv}' ), array( $this->d['who'][ $i ], $this->d['priv'][ $i ] ), $t );
		if ( empty( $fill['n'] ) ) {
			$t = preg_replace( '/,? \{n\}/u', '', $t );
		}
		foreach ( $fill as $k => $v ) {
			$t = str_replace( '{' . $k . '}', $v, $t );
		}
		return $t;
	}

	/* ---------- answers an administrator wrote on Tools > RAR-AI ---------- */

	/** @return array[] [ words[], answer ] */
	public static function lines( $text ) {
		$out = array();
		foreach ( preg_split( '/\R/u', (string) $text ) as $l ) {
			$x     = explode( '=', $l, 2 );
			$words = array_values( array_filter( array_map( array( 'RAR_AI_Bot_Answers', 'clean' ), explode( ',', $x[0] ) ), 'strlen' ) );
			if ( isset( $x[1] ) && $words && '' !== trim( $x[1] ) ) {
				$out[] = array( $words, trim( $x[1] ) );
			}
		}
		return $out;
	}

	/** The answer whose words are all in the question; the one with the most words wins. */
	public function taught( $q, $n ) {
		$all  = (array) get_option( self::OPTION, array() );
		$best = '';
		$top  = 0;
		foreach ( self::lines( isset( $all[ $this->bot ] ) ? $all[ $this->bot ] : '' ) as $x ) {
			$hit = count( $x[0] ) > $top;
			foreach ( $x[0] as $w ) {
				$w   = preg_quote( $w, '/' );
				$hit = $hit && preg_match( "/(?<![\\p{L}\\p{M}\\p{N}])$w/iu", "$q | $n | " . $this->norm( $q ) );
			}
			if ( $hit ) {
				$best = $x[1];
				$top  = count( $x[0] );
			}
		}
		return $best;
	}

	/* ---------- sums ---------- */

	private static function show( $n ) {
		$s    = number_format( abs( $n ), 2, '.', '' );
		$cent = rtrim( rtrim( substr( $s, -3 ), '0' ), '.' );
		return ( $n < 0 ? '-' : '' ) . preg_replace( '/^৳\x{00A0}/u', '', RAR_AI_Bot_Answers::tk( substr( $s, 0, -3 ) ) ) . $cent;
	}

	/** "25000 + 12%", "৫ লাখ থেকে ৭৫ হাজার বাদ দিলে কত?"; null when the message is not a sum. */
	public function calc( $raw ) {
		$s = strtr( mb_strtolower( RAR_AI_Bot_Answers::nc( $raw ), 'UTF-8' ), array( '০' => '0', '১' => '1', '২' => '2', '৩' => '3', '৪' => '4', '৫' => '5', '৬' => '6', '৭' => '7', '৮' => '8', '৯' => '9' ) );
		$s = preg_replace( array( '/(\d),(?=\d)/', '/[৳=?।,]|tk\b|taka\b/u' ), array( '$1', ' ' ), $s );
		if ( strlen( $s ) > 400 || preg_match( '/\d-\d+-\d|(^|\D)0\d{3}/', $s ) ) {
			return null; // A date or a phone number.
		}
		$unit = array( 'কোটি|koti|crore' => 1e7, 'লাখ|লক্ষ|lakh|lac|lak' => 1e5, 'হাজার|hajar|hazar|thousand|k(?![a-z])' => 1e3 );
		$one  = '(\d+(?:\.\d+)?) ?(' . implode( '|', array_keys( $unit ) ) . ')'; // "3 লাখ 50 হাজার" is one number.
		$s    = preg_replace_callback( "/$one(?: ?$one)*/u", static function ( $m ) use ( $unit, $one ) {
			preg_match_all( "/$one/u", $m[0], $all, PREG_SET_ORDER );
			$sum = 0;
			foreach ( $all as $x ) {
				foreach ( $unit as $p => $n ) {
					if ( preg_match( "/^($p)/u", $x[2] ) ) {
						$sum += $x[1] * $n;
						break;
					}
				}
			}
			return rtrim( rtrim( number_format( $sum, 2, '.', '' ), '0' ), '.' );
		}, $s );
		$swap = array(
			'শতাংশ|পার্সেন্ট|percent|per cent' => '%',
			'(\d[\d.]*) ?(?:এর |টাকার |er |of )(\d[\d.]*) ?%' => '$1*$2%',
			'(\d[\d.]*) ?% ?(?:of|এর) (\d[\d.]*)' => '$2*$1%',
			'(\d[\d.]*) (?:থেকে|theke) (\d[\d.]*) ?(%?) ?(?:টাকা )?(?:বাদ|বিয়োগ|কম|bad|minus)' => '$1-$2$3',
			'(\d[\d.]*) ?(?:কে|ke) (\d[\d.]*) (?:দিয়ে|diye) (?:ভাগ|vag|bhag)' => '$1/$2',
			'(\d[\d.]*) ?(?:কে|ke) (\d[\d.]*) (?:দিয়ে|diye) (?:গুণ|gun)' => '$1*$2',
			'যোগ|plus|jog' => '+',
			'বিয়োগ|বাদ|minus|biyog' => '-',
			'গুণন?|times|gun(?![a-z])|[x×✕]' => '*',
			'ভাগ|divided by|vag|bhag|÷' => '/',
			'দিলে|করলে|হয়|হবে|কত|কতো|সমান|হিসাব|করো|করুন|টাকা|হলে|বলো|dile|korle|hoy|hobe|koto|koro|hisab|calculate|what is|how much is|equals' => ' ',
		);
		foreach ( $swap as $p => $to ) {
			$s = preg_replace( '~' . RAR_AI_Bot_Answers::nc( $p ) . '~u', $to, $s );
		}
		$s = trim( $s );
		if ( ! preg_match( '~^[\d.+\-*/()% ]+$~', $s ) || ! preg_match( '~\d[ )%]*[+\-*/]+[ (]*\d~', $s ) ) {
			return null;
		}
		preg_match_all( '~\d+\.?\d*|\.\d+|[+\-*/()%]~', $s, $m );
		$i = 0;
		$v = self::sum( $m[0], $i );
		if ( null === $v || count( $m[0] ) !== $i || ! is_finite( $v ) || abs( $v ) > 1e15 ) {
			return null;
		}
		$line = preg_replace_callback( '/\d+\.?\d*/', static function ( $x ) {
			return self::show( (float) $x[0] );
		}, $s );
		return str_replace( array( '*', '/' ), array( '×', '÷' ), preg_replace( '~ *([+\-*/]) *~', ' $1 ', $line ) ) . ' = ' . self::show( $v );
	}

	/** Plus and minus; a% after them is a share of what stands before. */
	private static function sum( array $t, &$i ) {
		$a = self::part( $t, $i );
		if ( null === $a ) {
			return null;
		}
		$v = $a[0];
		while ( isset( $t[ $i ] ) && in_array( $t[ $i ], array( '+', '-' ), true ) ) {
			$o = $t[ $i++ ];
			$b = self::part( $t, $i );
			if ( null === $b ) {
				return null;
			}
			$x = $b[1] ? $v * $b[0] : $b[0];
			$v = '+' === $o ? $v + $x : $v - $x;
		}
		return $v;
	}

	private static function part( array $t, &$i ) {
		$a = self::atom( $t, $i );
		while ( null !== $a && isset( $t[ $i ] ) && in_array( $t[ $i ], array( '*', '/' ), true ) ) {
			$o = $t[ $i++ ];
			$b = self::atom( $t, $i );
			if ( null === $b || ( '/' === $o && 0.0 === (float) $b[0] ) ) {
				return null;
			}
			$a = array( '*' === $o ? $a[0] * $b[0] : $a[0] / $b[0], false );
		}
		return $a;
	}

	/** @return array|null [ value, is it a percentage ] */
	private static function atom( array $t, &$i ) {
		$x = isset( $t[ $i ] ) ? $t[ $i++ ] : '';
		if ( '-' === $x ) {
			$a = self::atom( $t, $i );
			return null === $a ? null : array( -$a[0], $a[1] );
		}
		if ( '(' === $x ) {
			$v = self::sum( $t, $i );
			if ( null === $v || ! isset( $t[ $i ] ) || ')' !== $t[ $i++ ] ) {
				return null;
			}
		} elseif ( is_numeric( $x ) ) {
			$v = (float) $x;
		} else {
			return null;
		}
		if ( isset( $t[ $i ] ) && '%' === $t[ $i ] ) {
			++$i;
			return array( $v / 100, true );
		}
		return array( $v, false );
	}

	/** Today's date, the day of the week or the time in the site's time zone; null when not asked. */
	public function clock( $n, $bn ) {
		if ( self::has( $n, '(কয়টা|কত|কটা) (বাজে|বাজল)|(এখন )?সময় কত|what( is|s)? (the )?time|time (কত|now)' ) ) {
			return ( $bn ? 'এখন সময় ' : 'It is ' ) . current_time( 'g:i A' ) . ( $bn ? '।' : '.' );
		}
		if ( count( explode( ' ', $n ) ) > 7 || ! self::has( $n, '(কি|কী|কোন) বার( |$)|বার (কি|কী)( |$)|আজ(কে|কের)? (কত )?(তারিখ|date)|(তারিখ|date) (কত|কী|কি)$|what day|today s date|what( is|s)? (the )?date' ) ) {
			return null;
		}
		$off = self::has( $n, 'আগামীকাল|tomorrow|(^| )কাল(কে)?( |$)' ) ? 1 : ( self::has( $n, 'গতকাল|yesterday' ) ? -1 : 0 );
		$d   = strtotime( current_time( 'Y-m-d' ) . ' ' . $off . ' day' );
		$day = array( 'রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার' );
		return $bn ? array( 'গতকাল ছিল ', 'আজ ', 'আগামীকাল ' )[ $off + 1 ] . $day[ (int) gmdate( 'w', $d ) ] . ', ' . gmdate( 'd-m-Y', $d ) . '।' : array( 'Yesterday was ', 'Today is ', 'Tomorrow is ' )[ $off + 1 ] . gmdate( 'l, d-m-Y', $d ) . '.';
	}

	/* ---------- Tools > RAR-AI ---------- */

	public static function form() {
		$all = (array) get_option( self::OPTION, array() );
		?>
		<h2>Bot-কে নিজে শেখান</h2>
		<p>এক লাইনে একটা উত্তর: <code>শব্দ, শব্দ = উত্তর</code>। প্রশ্নে সব শব্দ থাকলে bot এই উত্তরটাই দেয়, নিজের উত্তরের আগে। যেমন: <code>কত দিন, delivery = ঢাকায় ২ দিন, বাইরে ৪ দিন।</code> বাংলা শব্দ লিখলে "koto din"-ও ধরে।</p>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="rar_ai_taught">
			<?php wp_nonce_field( 'rar_ai_taught' ); ?>
			<?php foreach ( array( 'shop' => 'Customer bot (সবাই দেখবে, গোপন কিছু লিখবেন না)', 'staff' => 'Staff bot' ) as $k => $label ) : ?>
				<p><label for="rar-ai-taught-<?php echo esc_attr( $k ); ?>"><strong><?php echo esc_html( $label ); ?></strong></label><br>
				<textarea id="rar-ai-taught-<?php echo esc_attr( $k ); ?>" name="<?php echo esc_attr( $k ); ?>" rows="6" class="large-text"><?php echo esc_textarea( isset( $all[ $k ] ) ? $all[ $k ] : '' ); ?></textarea></p>
			<?php endforeach; ?>
			<?php submit_button( 'Save' ); ?>
		</form>
		<?php
	}

	public static function save() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'Access denied.', 'rar-ai-admin' ), '', array( 'response' => 403 ) );
		}
		check_admin_referer( 'rar_ai_taught' );
		$out = array();
		foreach ( array( 'shop', 'staff' ) as $k ) {
			$out[ $k ] = isset( $_POST[ $k ] ) ? mb_substr( sanitize_textarea_field( wp_unslash( $_POST[ $k ] ) ), 0, 20000 ) : '';
		}
		update_option( self::OPTION, $out, false );
		wp_safe_redirect( admin_url( 'tools.php?page=rar-ai-admin' ) );
		exit;
	}
}
