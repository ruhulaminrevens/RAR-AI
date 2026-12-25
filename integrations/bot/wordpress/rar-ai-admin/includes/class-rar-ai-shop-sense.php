<?php
/**
 * What a shopper means beyond the words of a product name: the kind of scent ("fresh", "long lasting"), follow-ups
 * that point back at the products just shown ("এর মধ্যে কোনটা ভালো", "একটা নিবো") and which of those suits best, with reasons.
 * Pure functions on plain arrays: no WordPress call here, so it can be tested without a site. Rules only, no AI model.
 */
defined( 'ABSPATH' ) || exit;

class RAR_AI_Shop_Sense {

	/**
	 * Kinds of scent: [ words in a question, words in a product's name, description or tags, Bangla label, English label ].
	 * The description words are English, because nabiad.com writes its product texts in English.
	 */
	const FEELS = array(
		'long'   => array( '(লং|long) ?-?(লাস্টিং|lasting)|বেশি ?ক্ষণ|অনেক ?ক্ষণ|দীর্ঘ ?(স্থায়ী|ক্ষণ)|টেকসই|সারা ?দিন|সারাদিন|all ?day|lasts? (long|all day)|long ?last|টিকে থাক|বেশি সময় থাক', 'long[- ]?lasting|all[- ]day|lasts? (up to|for|all)|\d+ ?(hours|hrs)|ঘণ্টা|intense|extrait', 'বেশিক্ষণ থাকে', 'lasts long' ),
		'fresh'  => array( 'ফ্রেশ|fresh|সতেজ|হালকা|\blight\b|সাইট্রাস|citrus|লেবু|lemon|অ্যাকোয়া|aqua|marine|ocean|সমুদ্র|পুদিনা|\bmint|ঠান্ডা|\bcool\b', 'fresh|citrus|lemon|lime|bergamot|grapefruit|orange|aqua|aquatic|marine|ocean|sea|mint|green|ozonic|cool|lavender', 'fresh', 'fresh' ),
		'sweet'  => array( 'মিষ্টি|\bsweet|ভ্যানিলা|vanilla|ফ্রুটি|fruity|ফলের', 'sweet|vanilla|fruity|caramel|honey|tonka|praline|berry|peach|apple|candy', 'মিষ্টি', 'sweet' ),
		'woody'  => array( 'উডি|woody|(^| )উড( |$)|\boud\b|(^| )উদ( |$)|আগর|কাঠ|মাস্ক|musk|কস্তুরী|অ্যাম্বার|amber|spicy|মশলা', 'wood|oud|agar|sandal|cedar|musk|amber|spic|leather|tobacco|vetiver|patchouli', 'woody', 'woody' ),
		'floral' => array( 'ফুলের|ফ্লোরাল|floral|গোলাপ|\brose|জুঁই|বেলি|jasmine', 'floral|flower|rose|jasmine|lily|iris|violet|blossom|peony', 'floral', 'floral' ),
		'strong' => array( 'কড়া|strong|intense|গাঢ়|ভারী|heavy', 'intense|strong|deep|bold|extrait', 'গাঢ়', 'strong' ),
	);

	/** "এর মধ্যে কোনটা ভালো", "which one is best": a choice among the products just shown. */
	const BEST = '(কোনটা|কোনটি|কোনটায়|কোনগুলো|কোনটার|কোনডা|কোন ?টা|\bwhich\b).*(বেস্ট|best|ভালো|ভাল|সেরা|নেব|নিব|নিবো|নেওয়া|নিলে|কিনব|suggest|সাজেস্ট|recommend|better|good|হবে)|(এর|এগুলোর|এগুলার|এইগুলোর|এইটার|এটার|এদের|এখান(কার)?|উপরের|এই ?গুলো?র?) ?(মধ্যে|মাঝে|থেকে)|(বেস্ট|best|সেরা|ভালো|ভাল) ?(কোনটা|কোনটি|which|one)|among (these|them)|of these|\bout of these|আপনি (কোনটা|কী) (বলেন|বলবেন|suggest)|আপনার (পছন্দ|suggestion|সাজেশন)';

	/** "একটা নিবো", "I'll take one": the shopper wants to buy, without saying which yet. */
	const WANT = '(একটা|একটি|১টা|1টা|এক ?টা|one) ?(নিব|নিবো|নেব|নেবো|নিতে চাই|কিনব|কিনবো|কিনতে চাই|চাই|দিন|দাও|দেন|order)|(নিতে|কিনতে) চাই|(নিব|নিবো|নেব|নেবো|কিনব|কিনবো)( |$)|i( will|\'ll| want to)? (take|buy|get) (one|it)|i want (one|to buy)|\border (one|it)\b';

	/** A short yes after "Cart-এ দেব?". */
	const YES = '^(হ্যাঁ|হ্যা|হা|হুম|জি|জ্বি|জী|ঠিক আছে|ঠিকাছে|আচ্ছা|ওকে|ok|okay|yes|yeah|ya|yup|sure|দিন|দাও|দেন|দিয়ে দিন|দিয়ে দাও|অবশ্যই|চলবে|নিব|নেব|নিবো|এটাই|এইটাই|ওটাই|that one|this one|go ahead)( (ভাই|আপু|প্লিজ|please|দিন|দাও|দেন|cart-?এ দিন))*$';

	/** "সেই রকম কিছু আছে", "anything like that": the last search again. */
	const SIMILAR = '(সেই|ঐ|ওই|এই|ওরকম|এরকম|সেরকম|এমন|ওমন)( ?রকম| ?ধরনের| ?type| ?টাইপের)?( কিছু| কোনো)? (আছে|পাওয়া|হবে|দেখান|দেখাও|দিন)|এরকম|ওরকম|সেরকম|সেই রকম|ওই রকম|ঐ রকম|anything like (that|this)|something like (that|this)|like that';

	/** Words that ask for products, so that "long lasting perfume খুঁজছি" is a search and "কতক্ষণ থাকে?" stays a question. */
	const ASKS = 'খুঁজ|খুজ|চাই|লাগবে|দরকার|আছে|আছেন|দেখান|দেখাও|দেখি|দিন|দাও|suggest|সাজেস্ট|recommend|কোনটা|কোনটি|ভালো|ভাল|সেরা|বেস্ট|best|looking|need|want|show|have|any|কিনব|কিনতে|নিব|নিতে|কিছু|type|টাইপ|ধরনের';

	/** "How long does it last", "how to make it last": knowledge questions, answered from talk/shop.json. */
	const HOW = '(কত|কতক্ষণ|কতো|কয়) ?(ক্ষণ|ঘণ্টা|ঘন্টা|সময়)|how (long|many hours)|কিভাবে|কীভাবে|how to|কেন|why|মানে|meaning|পার্থক্য|difference';

	/** The question without its words of scent, smell and occasion, so that they never become search words. */
	public static function strip( $q ) {
		foreach ( self::FEELS as $f ) {
			$q = preg_replace( '/' . RAR_AI_Bot_Answers::nc( $f[0] ) . '/iu', ' ', $q );
		}
		$q = preg_replace( '/' . RAR_AI_Bot_Answers::nc( '(ঘ্রাণ|গন্ধ|সুবাস|স্মেল)[\p{L}\p{M}]*|\b(smell|scent|smelling|type|kind|types)\b|টাইপ[\p{L}\p{M}]*|ধরনের|ধরণের|রকম|অফিস[\p{L}\p{M}]*|\boffice\b|প্রতিদিন[\p{L}\p{M}]*|\bdaily\b|\ber\b|\bjonno\b' ) . '/iu', ' ', $q );
		return trim( preg_replace( '/\s+/u', ' ', $q ) );
	}

	/** @return string[] Kinds of scent asked for, in the order of FEELS. */
	public static function feels( $q ) {
		$out = array();
		foreach ( self::FEELS as $k => $f ) {
			if ( preg_match( '/' . RAR_AI_Bot_Answers::nc( $f[0] ) . '/iu', $q ) ) {
				$out[] = $k;
			}
		}
		return $out;
	}

	/** The kind of product from its name: parfum, edp, edt, spray (body spray, deodorant) or other. */
	public static function type( $name ) {
		$n = mb_strtolower( $name, 'UTF-8' );
		if ( preg_match( '/\bextrait\b|\bparfum\b/u', $n ) && ! preg_match( '/eau de parfum|\bedp\b/u', $n ) ) {
			return 'parfum';
		}
		if ( preg_match( '/\bedp\b|eau de parfum/u', $n ) ) {
			return 'edp';
		}
		if ( preg_match( '/\bedt\b|eau de toilette/u', $n ) ) {
			return 'edt';
		}
		if ( preg_match( '/body ?spray|deodorant|\bdeo\b|body mist|\bmist\b/u', $n ) ) {
			return 'spray';
		}
		return 'other';
	}

	/**
	 * Products in the order that suits the shopper best, each with the reasons that are true of it.
	 *
	 * @param array[]  $items { id, name, text (lower case description and tags), in (in stock), sales, off (percent), rating, ratings, price }.
	 * @param string[] $feels Kinds of scent asked for.
	 * @return array[] { id, score, fit (scents asked for that it shows, 0 when out of stock), bn: string[], en: string[] }, best first.
	 */
	public static function rank( array $items, array $feels ) {
		$top = 0;
		foreach ( $items as $it ) {
			$top = max( $top, (int) $it['sales'] );
		}
		$out = array();
		foreach ( $items as $i => $it ) {
			$s    = 0.0;
			$fit  = 0; // How many of the scents asked for this product shows.
			$bn   = array();
			$en   = array();
			$type = self::type( $it['name'] );
			$text = $it['name'] . ' ' . $it['text'];
			foreach ( $feels as $f ) {
				if ( 'long' === $f ) {
					continue; // From the kind of product below; a description saying "long lasting" adds a little.
				}
				if ( preg_match( '/\b(' . self::FEELS[ $f ][1] . ')/iu', $text, $m ) ) {
					$s   += 3;
					++$fit;
					$bn[] = 'বর্ণনায় ' . mb_strtolower( $m[1], 'UTF-8' ) . ' ঘ্রাণের কথা আছে';
					$en[] = 'its description mentions ' . mb_strtolower( $m[1], 'UTF-8' );
				}
			}
			if ( in_array( 'long', $feels, true ) || in_array( 'strong', $feels, true ) ) {
				$s   += array( 'parfum' => 4, 'edp' => 3, 'edt' => 1, 'spray' => -2, 'other' => 0 )[ $type ];
				$fit += in_array( $type, array( 'parfum', 'edp' ), true ) ? 1 : 0;
				if ( 'parfum' === $type ) {
					$bn[] = 'Parfum, তাই সবচেয়ে বেশিক্ষণ থাকে';
					$en[] = 'it is a parfum, the longest lasting kind';
				} elseif ( 'edp' === $type ) {
					$bn[] = 'EDP, তাই সাধারণত ৬ থেকে ৮ ঘণ্টা থাকে';
					$en[] = 'it is an EDP, which usually lasts 6 to 8 hours';
				} elseif ( 'edt' === $type ) {
					$bn[] = 'EDT, সাধারণত ৩ থেকে ৫ ঘণ্টা থাকে';
					$en[] = 'it is an EDT, which usually lasts 3 to 5 hours';
				}
				if ( preg_match( '/\b(' . self::FEELS['long'][1] . ')/iu', $it['text'] ) ) {
					$s += 1;
				}
			} elseif ( in_array( 'fresh', $feels, true ) && in_array( $type, array( 'edt', 'spray' ), true ) ) {
				$s   += 1;
				$bn[] = 'edt' === $type ? 'EDT, হালকা আর দিনের বেলায় আরাম' : 'Body spray, হালকা আর সারা গায়ে দেওয়া যায়';
				$en[] = 'edt' === $type ? 'it is an EDT, light and easy for daytime' : 'it is a body spray, light for all over';
			}
			if ( ! $it['in'] ) {
				$s -= 20;
			}
			if ( $top > 0 && (int) $it['sales'] === $top ) {
				$s   += 1.5;
				$bn[] = 'এগুলোর মধ্যে সবচেয়ে বেশি বিক্রি হয়';
				$en[] = 'it sells the most of these';
			} elseif ( $top > 0 ) {
				$s += (int) $it['sales'] / $top;
			}
			if ( (int) $it['off'] >= 5 ) {
				$s   += min( 1.5, (int) $it['off'] / 20 );
				$bn[] = 'এখন ' . (int) $it['off'] . '% ছাড়';
				$en[] = 'it is ' . (int) $it['off'] . '% off now';
			}
			if ( (int) $it['ratings'] > 0 && (float) $it['rating'] >= 4 ) {
				$s   += (float) $it['rating'] - 3.5;
				$bn[] = 'ক্রেতারা ' . round( (float) $it['rating'], 1 ) . '/5 rating দিয়েছেন';
				$en[] = 'shoppers rate it ' . round( (float) $it['rating'], 1 ) . ' of 5';
			}
			$out[] = array( 'id' => (int) $it['id'], 'score' => $s, 'fit' => $it['in'] ? $fit : 0, 'bn' => $bn, 'en' => $en, 'i' => $i );
		}
		usort( $out, static function ( $a, $b ) {
			return $b['score'] <=> $a['score'] ?: $a['i'] <=> $b['i']; // Ties keep the shop's own order.
		} );
		return array_map( static function ( $r ) {
			unset( $r['i'] );
			return $r;
		}, $out );
	}

	/**
	 * The search, the scents asked for and markers, in the short text that the browser sends back with the next question.
	 * Markers start with "~" so that they never become search words.
	 */
	public static function pack( $search, array $feels, array $flags = array() ) {
		$m = array_map( static function ( $x ) {
			return '~' . $x;
		}, array_merge( $feels, $flags ) );
		return mb_substr( trim( $search . ' ' . implode( ' ', $m ) ), 0, 300 );
	}

	/** @return array [ the search without markers, scents, other markers ]. */
	public static function unpack( $about ) {
		$feels = array();
		$flags = array();
		$text  = preg_replace_callback( '/(^|\s)~([a-z]+)/', static function ( $m ) use ( &$feels, &$flags ) {
			if ( isset( self::FEELS[ $m[2] ] ) ) {
				$feels[] = $m[2];
			} else {
				$flags[] = $m[2];
			}
			return ' ';
		}, (string) $about );
		return array( trim( preg_replace( '/\s+/', ' ', $text ) ), array_values( array_unique( $feels ) ), array_values( array_unique( $flags ) ) );
	}

	/** What the shopper asked for, in words: "fresh আর বেশিক্ষণ থাকে". */
	public static function say( array $feels, $bn ) {
		$w = array_map( static function ( $f ) use ( $bn ) {
			return self::FEELS[ $f ][ $bn ? 2 : 3 ];
		}, $feels );
		if ( count( $w ) < 2 ) {
			return implode( '', $w );
		}
		$last = array_pop( $w );
		return implode( ', ', $w ) . ( $bn ? ' আর ' : ' and ' ) . $last;
	}

	/** One opening line about the scents asked for, from general knowledge (talk/shop.json says the same). */
	public static function tip( array $feels, $bn ) {
		$long  = in_array( 'long', $feels, true ) || in_array( 'strong', $feels, true );
		$fresh = in_array( 'fresh', $feels, true );
		if ( $long && $fresh ) {
			return $bn ? 'Fresh আর long lasting দুটোই চাইলে fresh ধরনের EDP সবচেয়ে ভালো: হালকা ঘ্রাণ, তবু সাধারণত ৬ থেকে ৮ ঘণ্টা থাকে।' : 'For fresh and long lasting together, a fresh EDP is best: a light scent that usually lasts 6 to 8 hours.';
		}
		if ( $long ) {
			return $bn ? 'বেশিক্ষণ থাকার জন্য EDP ভালো, সাধারণত ৬ থেকে ৮ ঘণ্টা থাকে। EDT থাকে ৩ থেকে ৫ ঘণ্টা।' : 'For a scent that lasts, an EDP is best: usually 6 to 8 hours. An EDT lasts 3 to 5.';
		}
		if ( $fresh ) {
			return $bn ? 'Fresh ঘ্রাণ হালকা আর সতেজ, দিনে আর গরমে আরাম।' : 'A fresh scent is light and clean, easy for daytime and hot weather.';
		}
		return '';
	}
}
