# Data sources and licences

Everything in the world comes from open data that can be downloaded without an account or key. This page lists what was actually integrated, what was only used for checking, and what was considered and left out.

Downloaded on 22 December 2026 by `pipeline/fetch.py`. Raw files stay in `data-cache/`, which is not needed to run the app. The [live weather](#live-weather) is the exception: the app itself fetches it while it runs.

## In the world

| Data | Used for | Resolution | Licence |
|---|---|---|---|
| [GEDTM30 v1.2](https://doi.org/10.7717/peerj.19673), OpenGeoHub | bare-earth terrain | 1″ (about 30 m) | CC BY 4.0 |
| [Copernicus DEM GLO-30](https://doi.org/10.5270/ESA-c5d3d65) | water levels of lakes, reservoirs and rivers; terrain within 200 m of lakes where it is the lower model; gaps in GEDTM30 | 1″ | Copernicus DEM licence |
| [Sentinel-2 L2A](https://sentinels.copernicus.eu), 28 July 2026, through [Earth Search](https://earth-search.aws.element84.com/v1) | colour of land and water, shorelines | 10 m | Copernicus Sentinel data terms |
| [ESA WorldCover 2021 v200](https://doi.org/10.5281/zenodo.7254221) | land cover; its Sentinel-2 composite colours the land beyond the main image | 10 m | CC BY 4.0 |
| [Canopy Height Maps v2](https://registry.opendata.aws/dataforgood-fb-forests/), Meta and World Resources Institute | position and height of trees | about 1 m | CC BY 4.0 |
| [Dominant Leaf Type 2018](https://land.copernicus.eu), Copernicus Land Monitoring Service | broadleaf or conifer | 10 m | Copernicus open access |
| [OpenStreetMap](https://www.openstreetmap.org/copyright), Geofabrik extract for Türkiye | names, peaks, rivers, lakes, coastline, quays, roads, districts; course of bridges, tunnels and railways, outlines of the airport and the landmarks, wind turbines; lighthouses and harbour lights, which mappers copied from the US list of lights (NGA Pub. 113) | vector | ODbL 1.0 |
| [Overture Maps buildings](https://docs.overturemaps.org/attribution/) 2026-12-16.0 | 432,867 footprints, of which 49,792 are from OpenStreetMap and the rest mostly Microsoft footprints. Left out are outlines that a model replaces, and vehicles, bridges and tunnel mouths on main roads that the Microsoft detection took for houses | vector | ODbL 1.0 |
| [WSF 3D v02](https://doi.org/10.1016/j.rse.2021.112877), DLR | estimate of building heights | 90 m | CC BY 4.0 |
| [Poly Haven](https://polyhaven.com) textures | ground close to the rider: grass, soil, rock, sand, asphalt | 1.3–50 m tiles | CC0 |
| MakeHuman base mesh with its shapes and rig, from [MPFB](https://github.com/makehumancommunity/mpfb2) (commit 30c159e), and the [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) | bodies, hair, eyes and skin of the players and spectators in the stadium | | CC0 1.0 |
| Models that the statue and the figures of 1919 started from | see [Statue and figures](#statue-and-figures) | | CC BY 4.0, CC0 1.0 |

The body data is by the MakeHuman Community (Data Collection AB, Joel Palmius, Jonas Hauquier). CC0 asks for no credit; the app names it all the same. The programs MakeHuman and MPFB are under other licences, and none of their code is used.

Bridges, tunnels, the airport and the landmarks are models of our own on these outlines. Where their dimensions come from is listed under [Sources for the models](#sources-for-the-models).

The satellite image was taken on one almost cloudless morning. Sentinel-2A recorded granules 36TXL, 36TYL, 36TXM and 36TYM at 11:39 local time. Sentinel-2B had passed ten minutes earlier and supplies the eastern edge (37TCF, 37TCG); its colours were matched to the first image by regression over the pixels both share.

### Required notices

- Contains modified Copernicus Sentinel data 2026.
- Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.
- © OpenStreetMap contributors, available under the Open Database License.
- Overture Maps Foundation; building data from OpenStreetMap contributors and Microsoft.
- GEDTM30: Ho et al. 2025, PeerJ 13:e19673, OpenGeoHub.
- © ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.
- Canopy Height Maps v2: Meta and World Resources Institute. Source imagery for CHM © 2016 Vantor.
- © European Union, Copernicus Land Monitoring Service 2018, European Environment Agency (EEA).
- World Settlement Footprint 3D: DLR, Esch et al. 2022, Remote Sensing of Environment 270, 112877.

All datasets were changed: reprojected to EPSG:5256, resampled, cleaned and combined. The app shows these notices under "Veri kaynakları / Data sources", a short credit in flight, and the film shows them on its last picture.

### What the ODbL means here

The shipped tiles contain material derived from OpenStreetMap and Overture (roads, bridges, streams, quays, names, buildings, outlines of the landmarks). If you publish the tiles, you must offer them, or the pipeline that makes them, under the ODbL. Pictures and films made with the app are produced works: they need the credit but not the share-alike licence.

## Sources for the models

Only facts were taken from these pages: dimensions, dates, places. No text, drawing or picture of them is part of the app.

| Model | Source of its dimensions |
|---|---|
| Samsun-Çarşamba Airport | Aeronautical Information Publication of DHMİ, 2026: [AD 2 LTFH](https://www.dhmi.gov.tr/AIPDocuments/LT_AD_2_LTFH_en.pdf) with its aerodrome and parking charts |
| Airfield of Samsun (LTFI) | OpenStreetMap, [airfield.directory](https://airfield.directory/airfield/LTFI) |
| Flag pole of Kavak | [Haberler](https://www.haberler.com/2-bin-metrekarelik-turk-bayragi-samsun-da-11791499-haberi/), [Yeni Şafak](https://www.yenisafak.com/foto-galeri/gundem/turkiyenin-en-buyuk-bayragi-samsunda-dalgalaniyor-2-ayda-bir-degistiriliyor-2036735) |
| Bandırma | [Wikipedia](https://en.wikipedia.org/wiki/SS_Band%C4%B1rma), [Vikipedi](https://tr.wikipedia.org/wiki/Band%C4%B1rma_Vapuru); its new place: [DHA](https://www.dha.com.tr/yerel-haberler/samsun/bandirma-gemi-muzesi-karadan-yurutuldu-2908241), [Hürriyet Daily News](https://www.hurriyetdailynews.com/amp/bandirma-ferry-makes-overland-journey-to-ataturks-landing-site-224292) |
| Büyük Cami | [thesis of Atatürk Üniversitesi](https://eski.atauni.edu.tr/yuklemeler/32ae9beb68b208142bf7385523ec739e.pdf), pp. 144–151 |
| Onur Anıtı | K. Osma in [Erdem 11/33](https://dergipark.org.tr/tr/download/article-file/687322) and in [Cumhuriyet Dönemi Anıt Heykelleri](https://isteataturk.com/g/icerik/Ataturk-Heykeli-Samsun/1554), [Vikipedi](https://tr.wikipedia.org/wiki/Onur_An%C4%B1t%C4%B1_(Samsun)), [Province of Samsun](https://samsun.ktb.gov.tr/TR-216768/onur-aniti.html); restoration of 2026: [Haber Expres](https://www.haberexpres.com.tr/samsun-da-onur-aniti-restorasyonu-tamamlandi/173883); all else measured in [photographs](#statue-and-figures) |
| Amazon monument and lions | [Dünya](https://www.dunya.com/gundem/amazonlar-koylerine-yerlesti-haberi-182894) |
| 19 Mayıs Stadium | [StadiumDB](https://stadiumdb.com/stadiums/tur/samsun_19_mayis_stadyumu), [Wikipedia](https://en.wikipedia.org/wiki/Samsun_19_May%C4%B1s_Stadium) |
| Sheraton | [Wikipedia](https://en.wikipedia.org/wiki/Sheraton_Hotel_Samsun) |
| Clock tower of Samsun | [Wikipedia](https://en.wikipedia.org/wiki/Samsun_Clock_Tower) |
| Göğceli mosque | [Vikipedi](https://tr.wikipedia.org/wiki/G%C3%B6%C4%9Fceli_Camii) |
| Çetinkaya Bridge | [Samsun municipality](https://samsun.bel.tr/samsunda-yasam/gezilecek-yerler/cetinkaya-koprusu), [Bafra municipality](https://bafra.bel.tr/Sayfa/5fc0a52cfdcac104104ae405/Cetinkaya-Koprusu) |
| Old bridge of Çarşamba | [Province of Samsun](https://samsun.ktb.gov.tr/TR-216919/tarihi-carsamba-koprusu.html), [Vikipedi](https://tr.wikipedia.org/wiki/Tarihi_%C3%87ar%C5%9Famba_K%C3%B6pr%C3%BCs%C3%BC) |
| Bird sanctuary | [Wikipedia](https://en.wikipedia.org/wiki/K%C4%B1z%C4%B1l%C4%B1rmak_Delta), [TRT Haber](https://www.trthaber.com/haber/yasam/kus-cenneti-dogal-yasam-alaniyla-ilgi-cekiyor-378316.html), [Son Dakika](https://www.sondakika.com/guncel/haber-koruma-calismalari-kizilirmak-deltasi-nda-saz-20549330/) on the purple swamphen |
| Tütün İskelesi | [Haber7](https://www.haber7.com/seyahat/haber/2976325-milli-mucadelenin-ilk-adimlarinin-atildigi-kurtulus-yolu); who landed: [Province of Samsun](https://samsun.ktb.gov.tr/TR-280858/ataturk39le-samsuna-cikanlar.html) |
| Uniforms of 1919 | see [Statue and figures](#statue-and-figures) |
| Amisos cable car | [Wikipedia](https://en.wikipedia.org/wiki/Samsun_Amisos_Hill_Gondola) |
| Wind turbines | [thewindpower.net](https://www.thewindpower.net/windfarm_en_15391_alize.php), [Global Energy Monitor](https://gem.wiki/Kayad%C3%BCz%C3%BC_wind_farm) |

What these pages do not say was measured in photographs, or assumed ([which is which](GEO_ACCURACY.md#landmarks)). The photographs of these places are from Wikimedia Commons under free licences and were only looked at: SAMSUN BANDIRMA VAPURU, Bandırma Vapuru, Samsun Büyük Camii (Öner Akgün), Samsun Great Mosque 2846 to 2848, Büyük Camii, Amazon Anıtı, Saathane Meydanı, Vezirköprü Saat Kulesi, Göğceli Camii, Samsun 19 Mayıs Stadyumu (Ekim 2019), Samsun sheraton, Sheraton Samsun, Samsun Çarşamba Airport and its control tower.

### Statue and figures

**The Statue of Honour is a work of Heinrich Krippel** (Vienna, 27 September 1883 – 5 April 1945, [Österreichisches Biographisches Lexikon](https://www.biographien.ac.at/oebl/oebl_K/Krippel_Heinrich_1883_1945.xml)), cast by the Vereinigte Metallwerke in Vienna and unveiled in Samsun on 15 January 1932. Türkiye and the European Union protect a work until 70 years after the death of its author, so it has been in the public domain there since 1 January 2016. The app shows a replica of it with its four bronze plates. The relief with the ammunition is signed KRIPPEL. The one with the people carries no signature that the photographs show; it belongs to the same commission. The United States counts differently, 95 years from publication, which may protect the monument there until the end of 2027. Keep that in mind if you publish the app there.

**Measured in photographs.** Statue, pedestal and plates were modelled for this app. The position of the camera was solved for 25 of the photographs below, and the model was formed until its outline and its folds lay on theirs ([how close it comes](GEO_ACCURACY.md#statue-of-honour)). No photograph is part of the app; the finest grain of the horse's skin and of the plates was taken from photographs under CC0.

| Photographer | Pictures by year | Licence |
|---|---|---|
| Cobija | [2014](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_detay.JPG), [2014](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1.JPG), [2016](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_kaide_sa%C4%9F_kabartma.jpg), [2016](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_kaide_sol_kabartma.jpg), [2016](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_kaide_%C3%B6n_kabartma.JPG), [2016](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_kaide_arka_kabartma.JPG) | CC0 |
| Elenktra | [2022](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1,_2022.jpg) | CC0 |
| newspaper Cumhuriyet | [1931](https://commons.wikimedia.org/wiki/File:Cumhuriyet_1931_tesrinievvel_13.pdf) | Public domain |
| James Bedner | [1973](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_heykel,_1973.jpg) | Public domain |
| unknown | [1939](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_%C3%A7aprazdan,_1939.jpg), [1931](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_d%C3%B6k%C3%BCmhanede.jpg), [1932](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_etraf%C4%B1nda_bahriyelilerin_merasimi.jpg), [1931](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_son_r%C3%B6tu%C5%9Flar.jpg), [1932](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1,_1932-33.jpg), [1931](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_profil,_1931.jpg), [1938](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_ve_Kefeli_Apartman%C4%B1.jpg), [1941](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1,_1941.jpg) | Public domain |
| unknown (Nationaal Archief / Spaarnestad Photo) | [1931](https://www.flickr.com/photos/nationaalarchief/6941436439/) | no known copyright restrictions (Flickr Commons) |
| Haluk Comertel | [2008](https://commons.wikimedia.org/wiki/File:ATAT%C3%9CRK_ANITI_SAMSUN_-_panoramio.jpg) | CC BY 3.0 |
| İsmail Soytekinoğlu | [2007](https://commons.wikimedia.org/wiki/File:Samsun_by_ismail_soytekino%C4%9Flu_-_panoramio_-_ismail_soytek%C4%B1noglu.jpg) | CC BY-SA 3.0 |
| Kurt Kulac | [2006](https://commons.wikimedia.org/wiki/File:Atat%C3%BCrk02.jpg) | CC BY-SA 3.0 |
| Öner Akgün | [2006](https://commons.wikimedia.org/wiki/File:Samsun_park_-_panoramio_-_%C3%96ner_Akg%C3%BCn.jpg) | CC BY-SA 3.0 |
| 06HAYDAR06 | [2023](https://commons.wikimedia.org/wiki/File:Samsun_Onur_An%C4%B1t%C4%B1.jpg) | CC BY-SA 4.0 |
| Cobija | [2017](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_ve_turistler.jpg) | CC BY-SA 4.0 |
| Dosseman | [2004](https://commons.wikimedia.org/wiki/File:Samsun_Onur_An%C4%B1t%C4%B1_2880.jpg) | CC BY-SA 4.0 |
| Zeynel Cebeci | [2010](https://commons.wikimedia.org/wiki/File:Statue_of_Honor,_Samsun_02.jpg), [2010](https://commons.wikimedia.org/wiki/File:Statue_of_Honor,_Samsun_03.jpg), [2010](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1,_Samsun.jpg) | CC BY-SA 4.0 |
| 𐰇𐱅𐰚𐰤 | [2021](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_(gece)_3.jpg), [2021](https://commons.wikimedia.org/wiki/File:Onur_An%C4%B1t%C4%B1_(gece).jpg) | CC BY-SA 4.0 |

**Models that were reshaped.** These lines have to stay with the app wherever the figures are shown:

- *Horse of the statue:* based on ["Horse running"](https://sketchfab.com/3d-models/horse-running-cd75d662c61e47be9b7eed198bbc4653) by Verena Stabel (Verena Boeck), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), changed.
- *Heads of Atatürk:* based on ["Atatürk Büstü"](https://sketchfab.com/3d-models/ataturk-bustu-c065f9e7d834429693f69a3d46471af5) by tansusayiner, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), changed: corrected after portraits of 1917 to 1937 in the public domain ([April 1919](https://commons.wikimedia.org/wiki/File:9._Ordu_M%C3%BCfetti%C5%9Fi_Mustafa_Kemal_Pa%C5%9Fa.png), [1920s](https://commons.wikimedia.org/wiki/File:Ghazi_Moustapha_Kemal_Pasha_LCCN2014716853.jpg), [about 1925](https://commons.wikimedia.org/wiki/File:Recueil._Portraits_de_Mustafa_Kemal_Atat%C3%BCrk_-_btv1b10336532h.jpg), [1929](https://commons.wikimedia.org/wiki/File:Orman_%C3%87iftli%C4%9Fi,_Ankara,_14_Temmuz_1929_(5).png), [1930](https://commons.wikimedia.org/wiki/File:Portrait_photograph_of_Mustafa_Kemal_in_military_uniform_1930.jpg), [1930](https://commons.wikimedia.org/wiki/File:Mustapha_Kemal_-_btv1b9048283v.jpg), [early 1930s](https://commons.wikimedia.org/wiki/File:Portret_van_de_Turkse_leider_Mustafa_Kemal_Ataturk_(Atat%C3%BCrk_Kemal_Pascha)_(1881-1938)_in_westers,_SFA003017837.jpg), [after 1934](https://commons.wikimedia.org/wiki/File:K._Ataturk_president_de_la_Republique_Turque.jpg)), the head of the statue also after the photographs above. The page does not say whether the bust is the author's own sculpture or a scan of an existing one.
- *Hands, and bodies and heads of the figures of 1919:* Human Base Meshes of the Blender Studio, CC0.

**The figures of 1919 are our own work.** Atatürk stands on the foredeck of the Bandırma in the service dress of a brigadier, the way his aide Muzaffer Kılıç remembered him on deck on the morning of 19 May 1919: shaved, in uniform, his hands behind his back, looking at Samsun ([what is certain about it](GEO_ACCURACY.md#the-figures-of-1919)). No photograph of that day is known. Cut, cords, medal and fur cap follow photographs of [April](https://commons.wikimedia.org/wiki/File:9._Ordu_M%C3%BCfetti%C5%9Fi_Mustafa_Kemal_Pa%C5%9Fa.png) and [July 1919](https://commons.wikimedia.org/wiki/File:Mustafa_Kemal_Pa%C5%9Fa,_Erzurum,_5_Temmuz_1919.png), the way he holds his hands one of [1917](https://commons.wikimedia.org/wiki/File:Mirliva_Mustafa_Kemal.jpg), all in the public domain, and these texts: the dress regulation of 1909 with its amendments ([S. A. Silay](https://dergipark.org.tr/tr/pub/19maysbd/article/1833180)), a thesis on the uniforms of the time ([D. Alkama](https://nek.istanbul.edu.tr/ekos/TEZ/ET000040.pdf)), and the words of witnesses ([M. Turp](https://www.akademiktarihtr.com/wp-content/uploads/2019/05/Kurtulu%C5%9Fa-3-Kala-Mustafa-Kemal-Pa%C5%9Fan%C4%B1n-3-G%C3%BCnl%C3%BCk-Samsun-Yolculu%C4%9Fu-1.pdf), [the two captains](https://turkinkilabi.com/bandirma-vapurunun-kaptanlari-anlatiyor/), [M. Çapa](https://tuba.gov.tr/files/yayinlar/tarih-serisi/TUBA-978-625-8352-68-9_ch07.pdf)). The list of his 18 companions is that of the [Province of Samsun](https://samsun.ktb.gov.tr/TR-280858/ataturk39le-samsuna-cikanlar.html); the number goes back to Fethi Tevetoğlu. Murat Bardakçı counts 23 officers and officials and 25 other ranks from the visa papers of the ship. The modern figures in the museum ship and those by the sculptor Adil Çelik on the Tütün İskelesi are protected works. They were not copied, neither their form nor their arrangement.

### Bridges and tunnels

For the bridges and tunnels no published heights were found. Clearances, gradients and depths of decks are the usual ones of roads and railways.

## Live weather

The app asks these services itself, straight from the browser. They need no account and no key.

| Service | What comes from it | How current | Licence |
|---|---|---|---|
| [Open-Meteo](https://open-meteo.com/en/docs) | calculated weather at 35 places: temperature, humidity, rain, snow, three storeys of clouds, sight, wind, lying snow | for the current quarter of an hour | [CC BY 4.0](https://open-meteo.com/en/licence); the free service is for [non-commercial use](https://open-meteo.com/en/terms) |
| [EUMETView](https://view.eumetsat.int) of EUMETSAT | cloud mask and height of the cloud tops from Meteosat, as coloured maps | every 15 minutes, 20 to 35 minutes old on arrival | [CC BY 4.0](https://www-cdn.eumetsat.int/files/2026-01/45173%20-%20Data_Policy.pdf) |
| [MET Norway](https://api.met.no/weatherapi/tafmetar/1.0/documentation) | reports (METAR) of the airports Samsun-Çarşamba, Merzifon, Sinop, Tokat and Ordu-Giresun | every half hour to hour, at Sinop and Tokat by day only | [NLOD 2.0 and CC BY 4.0](https://api.met.no/doc/License) |

One refresh counts as about 56 of the 10,000 calls a day that Open-Meteo allows. A page that is visible around the clock needs about half of them.

The requests contain nothing but the fixed coordinates of the 35 places and the box around the province. There are no cookies and no identifiers. As with any website, the services see the internet address of the computer and the address of the page; MET Norway [keeps a log](https://api.met.no/doc/TermsOfService). With "Live weather" switched off, the app asks none of them.

### How close it comes

The merged weather was made again for 119 moments between 8 and 23 December 2026, each time only from what was known at that moment, and compared with the next reports of the five airports (434 in all).

| | Model alone | All three sources, at the airports | The same for a place without an airport |
|---|---|---|---|
| Low clouds: mean error of the covered share | 0.14 | 0.08 | 0.13 |
| More or less than 60 % covered: right | 85 % | 93 % | 88 % |
| Rain or snow, 63 cases: seen | 44 | 55 | 44 |
| False alarms | 27 | 21 | 30 |
| Sight: wrong by a factor of | 1.19 | 1.11 | 1.18 |
| Temperature: mean error | 2.0° | 1.2° | 2.0° |
| Wind: mean error | 2.6 m/s | 2.0 m/s | 2.6 m/s |
| Base of the low clouds: mean error | 331 m | 166 m | 318 m |

For the last column each airport was left out in turn and judged by the others, which are about 100 km away. There only the clouds get better, mostly thanks to the satellite; everything else is as good as the model. Close to Samsun-Çarşamba airport the weather is therefore much more reliable than in Vezirköprü.

What this does not show: the rule for the satellite was chosen on the same days, so other days may come out a little worse. High clouds could not be checked, because the airports do not report them. Only December was tested, not the thunderstorms of summer.

### Required notices for the weather

- Weather data by [Open-Meteo.com](https://open-meteo.com/). The app shows this link wherever a page lists the weather, and names all three services at the lower edge of the picture in flight.
- Data from MET Norway.
- Contains modified EUMETSAT Meteosat products 2026.

The recorded weather of the tests comes from the same services, except the airport reports, which are from the [Aviation Weather Center](https://aviationweather.gov) of the US National Weather Service ([origin of each file](../tests/fixtures/weather/README.md)). The older reports behind the accuracy checks are from the [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) and the Aviation Weather Center; they are not part of the project.

## Only for checking

| Data | Checked against it |
|---|---|
| [JRC Global Surface Water](https://global-surface-water.appspot.com) 1984–2021 (Pekel et al. 2016) | shorelines, lakes, position of the satellite image |
| SRTM, from the [AWS terrain tiles](https://registry.opendata.aws/terrain-tiles/) | heights |
| Copernicus DEM GLO-30 | heights and mountain skylines |
| Published reservoir levels, peak heights, province area | levels, summits, coverage |

GEDTM30 was itself made from Copernicus DEM and ALOS World 3D with satellite lidar as training data ([Ho et al. 2025](https://peerj.com/articles/19673)). Agreement with Copernicus therefore shows that nothing went wrong on the way into the app, but it is not independent proof of accuracy. [GEO_ACCURACY.md](GEO_ACCURACY.md) keeps the two apart.

## Considered and left out

| Source | Reason |
|---|---|
| Google 3D Tiles, Mapbox, Bing Maps, Cesium ion | need a key or an account |
| Esri World Imagery | terms do not allow a local cache for this use |
| FABDEM | non-commercial licence |
| JRC GHSL building height | the download service was not available |
| OpenAerialMap | no images of the province |
| [GlobalBuildingAtlas](https://github.com/zhu-xlab/GlobalBuildingAtlas) | its heights and the outlines it adds to OpenStreetMap and Microsoft are CC BY-NC 4.0, which cannot be merged with ODbL data |
| EMODnet Bathymetry 2022 | downloaded, but depth is not visible from the air here, so it is not used |
| Weather stations of the Turkish State Meteorological Service (MGM) | the data is [sold through MEVBİS](https://mgm.gov.tr/site/urunler.aspx); no documented free interface was found |
| Rain picture of EUMETView | of its 53 warnings 44 were false, and it saw 9 of 21 rainy moments |

A sub-metre aerial image with a licence for local storage was not found. It would be the single largest improvement: colour below 10 m is currently generic. For the weather it would be measurements from stations in the districts.

## Software

| Package | Licence |
|---|---|
| three.js 0.188 | MIT |
| Vite 8, Vitest 5 | MIT |
| TypeScript 7, Playwright 1.66 | Apache 2.0 |
| Sofia Sans Semi Condensed, Source Serif 4 (Fontsource) | OFL 1.1 |
| Python: NumPy, SciPy, Shapely, Rasterio, pyproj, Pillow, DuckDB | BSD, MIT or MIT-CMU style licences |
| Only to build the statues: meshoptimizer 1.1, Blender 5.2 | MIT, GPL 3.0 |

## Sound

Wind, rain and thunder in the app are filtered noise. Crowd, drums, horn, brooms and strikes in the stadium are synthesised as well. The music of the film is original: `tools/score.py` composes and synthesises it from scratch. No samples or recordings are used.
