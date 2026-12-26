// 目印の場所。世界の果ての港や島や岬で、数百 km 先に公海がある（docs/rules-draft.md「海の決め方」）。
// 月の昇る場所は 1 日で地球を回り、季節でも南北に動く。どの時刻にも、月が昇って間もない海がいくつかあるように、
// 地球全体に、すきまなく置いている。足したり外したりしたら、scripts/make-offshore.py、make-seacolour.py、balance-seas.mjs の順に作り直す
export type FathomPort = {
    name: string
    query: string
    label: string
    /** 港の緯度・経度。目印として、ソナーに日本から見た方角と距離で映す。潜るのはここから数百 km 先の公海（offshoreData.ts）。画面では、この港から見た方角と距離で言う */
    lat: number
    lon: number
  }
  
  export const PORTS: FathomPort[] = [
    // 北極圏・極北
    { name: 'Svalbard', query: 'Svalbard, NO', label: '北極圏 / スヴァールバル', lat: 78.75, lon: 20.35 },
    { name: 'Nuuk', query: 'Nuuk, GL', label: 'グリーンランド / ヌーク', lat: 64.18, lon: -51.74 },
    { name: 'Utqiagvik', query: 'Utqiagvik, US', label: 'アラスカ最北 / ウトキアグヴィク', lat: 71.29, lon: -156.79 },
    // 暖かい海が少なかったので、似た北極圏の海（トロムソ・イカルイト）と入れ替えた
    { name: 'Galapagos', query: 'Puerto Ayora, EC', label: '赤道の太平洋 / ガラパゴス諸島', lat: -0.75, lon: -90.31 },
    { name: 'Rodrigues', query: 'Port Mathurin, MU', label: 'インド洋の孤島 / ロドリゲス島', lat: -19.68, lon: 63.42 },
    // インド洋の東（東経 64〜123 度）に、月が昇ったばかりの海がない時間が残っていたので足した
    { name: 'Cocos Islands', query: 'West Island, CC', label: 'インド洋の環礁 / ココス諸島', lat: -12.19, lon: 96.83 },
    
    // 絶海の孤島
    { name: 'Tristan da Cunha', query: 'Edinburgh of the Seven Seas, SH', label: '世界一孤立した島 / トリスタン・ダ・クーニャ', lat: -37.07, lon: -12.31 },
    { name: 'Easter Island', query: 'Hanga Roa, CL', label: '絶海 / イースター島', lat: -27.15, lon: -109.43 },
    { name: 'Pitcairn', query: 'Adamstown, PN', label: '絶海 / ピトケアン諸島', lat: -25.07, lon: -130.1 },
    { name: 'Faroe Islands', query: 'Torshavn, FO', label: '北大西洋 / フェロー諸島', lat: 62.01, lon: -6.77 },
    { name: 'Azores', query: 'Ponta Delgada, PT', label: '大西洋の孤島 / アゾレス諸島', lat: 37.74, lon: -25.67 },
    
    // 世界の南端
    { name: 'Ushuaia', query: 'Ushuaia, AR', label: '世界最南端の都市 / ウシュアイア', lat: -54.81, lon: -68.32 },
    // ウシュアイアと近いプンタ・アレーナスの代わりに、タスマン海の孤島へ
    { name: 'Lord Howe Island', query: 'Lord Howe Island, AU', label: 'タスマン海の孤島 / ロード・ハウ島', lat: -31.55, lon: 159.09 },
    { name: 'Stanley', query: 'Stanley, FK', label: 'フォークランド諸島 / スタンリー', lat: -51.69, lon: -57.86 },
    { name: 'Grytviken', query: 'Grytviken, GS', label: 'サウスジョージア島 / グリトビケン', lat: -54.28, lon: -36.51 },
    
    // 荒涼たる大地
    { name: 'Petropavlovsk', query: 'Petropavlovsk-Kamchatsky, RU', label: 'カムチャツカ半島 / ペトロパブロフスク', lat: 53.02, lon: 158.65 },
    { name: 'Vardo', query: 'Vardo, NO', label: 'バレンツ海 / ヴァルドー', lat: 70.33, lon: 30.96 },
    { name: 'Socotra', query: 'Hadibu, YE', label: 'インド洋の秘境 / ソコトラ島', lat: 12.65, lon: 54.02 },
    
    // 日本の最果て
    { name: 'Ogasawara', query: 'Ogasawara, JP', label: '太平洋 / 小笠原諸島', lat: 27.09, lon: 142.19 },
    { name: 'Nemuro', query: 'Nemuro, JP', label: 'オホーツク海 / 納沙布', lat: 43.33, lon: 145.58 },
    { name: 'Yonaguni', query: 'Yonaguni, JP', label: '国境の島 / 与那国', lat: 24.47, lon: 123 },
    
    // 荒ぶる海
    { name: 'Cape of Good Hope', query: 'Cape Town, ZA', label: '喜望峰 / ケープタウン', lat: -33.93, lon: 18.42 },
    // ブレスト（本土の港町）の代わりに、南太平洋の島へ
    { name: 'Cook Islands', query: 'Avarua, CK', label: '南太平洋 / クック諸島', lat: -21.21, lon: -159.77 },
    { name: 'St. John\'s', query: 'St. John\'s, CA', label: '霧の海 / セントジョンズ', lat: 47.56, lon: -52.71 },

    // インド洋
    { name: 'Chagos Islands', query: 'Diego Garcia, IO', label: 'インド洋のまんなか / チャゴス諸島', lat: -7.31, lon: 72.41 },
    { name: 'Reunion', query: 'Saint-Denis, RE', label: 'インド洋の火山の島 / レユニオン島', lat: -21.1, lon: 55.5 },
    { name: 'Madagascar', query: 'Faux Cap, MG', label: 'インド洋の大きな島 / マダガスカル島', lat: -25.6, lon: 45.13 },
    { name: 'Enggano', query: 'Enggano, ID', label: 'スマトラ島の南西 / エンガノ島', lat: -5.38, lon: 102.25 },
    { name: 'Exmouth', query: 'Exmouth, AU', label: 'オーストラリアの北西 / エクスマウス', lat: -21.93, lon: 114.13 },
    { name: 'Esperance', query: 'Esperance, AU', label: 'オーストラリアの南 / エスペランス', lat: -33.86, lon: 121.89 },
    { name: 'Amsterdam Island', query: 'Martin-de-Vivies, TF', label: 'インド洋の孤島 / アムステルダム島', lat: -37.8, lon: 77.57 },
    { name: 'Marion Island', query: 'Marion Island, ZA', label: '南インド洋 / マリオン島', lat: -46.88, lon: 37.86 },
    { name: 'Crozet Islands', query: 'Alfred Faure, TF', label: '南インド洋 / クロゼ諸島', lat: -46.43, lon: 51.86 },
    { name: 'Kerguelen', query: 'Port-aux-Francais, TF', label: '南インド洋 / ケルゲレン諸島', lat: -49.35, lon: 70.22 },

    // 太平洋
    { name: 'Minamitorishima', query: 'Minamitorishima, JP', label: '日本の東の端 / 南鳥島', lat: 24.29, lon: 153.98 },
    { name: 'Palau', query: 'Koror, PW', label: '西太平洋 / パラオ', lat: 7.34, lon: 134.48 },
    { name: 'Wake Island', query: 'Wake Island, UM', label: '太平洋の環礁 / ウェーク島', lat: 19.28, lon: 166.65 },
    { name: 'Hawaii', query: 'Hilo, US', label: '太平洋のまんなか / ハワイ島', lat: 19.73, lon: -155.09 },
    { name: 'Kiritimati', query: 'Kiritimati, KI', label: '赤道の太平洋 / キリティマティ島', lat: 1.87, lon: -157.43 },
    { name: 'Kodiak', query: 'Kodiak, US', label: 'アラスカの南 / コディアック島', lat: 57.79, lon: -152.41 },
    { name: 'Guadalupe Island', query: 'Guadalupe Island, MX', label: 'メキシコの西 / グアダルーペ島', lat: 29.05, lon: -118.28 },
    { name: 'Socorro', query: 'Socorro Island, MX', label: 'メキシコの西 / ソコロ島', lat: 18.79, lon: -110.97 },
    { name: 'Sala y Gomez', query: 'Sala y Gomez, CL', label: '絶海 / サラ・イ・ゴメス島', lat: -26.47, lon: -105.36 },
    { name: 'Robinson Crusoe Island', query: 'San Juan Bautista, CL', label: 'チリの西 / ロビンソン・クルーソー島', lat: -33.64, lon: -78.83 },
    { name: 'Rapa', query: 'Ahurei, PF', label: '南太平洋の孤島 / ラパ島', lat: -27.6, lon: -144.35 },
    { name: 'Cape Reinga', query: 'Cape Reinga, NZ', label: 'ニュージーランドの北の端 / レインガ岬', lat: -34.42, lon: 172.68 },
    { name: 'Tasmania', query: 'Southport, AU', label: 'オーストラリアの南東 / タスマニア島', lat: -43.64, lon: 146.83 },
    { name: 'Campbell Island', query: 'Campbell Island, NZ', label: 'ニュージーランドの南 / キャンベル島', lat: -52.55, lon: 169.15 },
    { name: 'Macquarie Island', query: 'Macquarie Island, AU', label: '南極海のふち / マッコーリー島', lat: -54.5, lon: 158.94 },
    { name: 'Point Nemo', query: 'Point Nemo', label: '陸からいちばん遠い海 / ポイント・ネモ', lat: -48.88, lon: -123.39 },

    // 大西洋と南極海
    { name: 'Bermuda', query: 'Hamilton, BM', label: '大西洋 / バミューダ諸島', lat: 32.3, lon: -64.78 },
    { name: 'Cape Farewell', query: 'Nanortalik, GL', label: 'グリーンランドの南の端 / フェアウェル岬', lat: 59.77, lon: -43.92 },
    { name: 'Cape Verde', query: 'Praia, CV', label: '大西洋 / カーボベルデ', lat: 14.92, lon: -23.51 },
    { name: 'Cayenne', query: 'Cayenne, GF', label: '南アメリカの北東 / カイエンヌ', lat: 4.93, lon: -52.33 },
    { name: 'Saint Helena', query: 'Jamestown, SH', label: '大西洋の孤島 / セントヘレナ島', lat: -15.95, lon: -5.7 },
    { name: 'Walvis Bay', query: 'Walvis Bay, NA', label: 'ナミビア / ウォルビスベイ', lat: -22.96, lon: 14.51 },
    { name: 'Cape Agulhas', query: 'Agulhas, ZA', label: 'アフリカの南の端 / アガラス岬', lat: -34.83, lon: 20 },
    { name: 'Mar del Plata', query: 'Mar del Plata, AR', label: 'アルゼンチン / マル・デル・プラタ', lat: -38, lon: -57.55 },
    { name: 'Bouvet Island', query: 'Bouvet Island, BV', label: '南極海の無人島 / ブーベ島', lat: -54.42, lon: 3.36 },
    { name: 'South Sandwich Islands', query: 'South Sandwich Islands, GS', label: '南極海 / サウスサンドウィッチ諸島', lat: -57.8, lon: -26.4 }
  ]