"""Google Trends subregions and explicit, model-free writing-system filters."""
import unicodedata

INDIA = {
    'AN':'Andaman and Nicobar Islands','AP':'Andhra Pradesh','AR':'Arunachal Pradesh',
    'AS':'Assam','BR':'Bihar','CH':'Chandigarh','CT':'Chhattisgarh','DN':'Dadra and Nagar Haveli',
    'DD':'Daman and Diu','DL':'Delhi','GA':'Goa','GJ':'Gujarat','HR':'Haryana',
    'HP':'Himachal Pradesh','JK':'Jammu and Kashmir','JH':'Jharkhand','KA':'Karnataka',
    'KL':'Kerala','LD':'Lakshadweep','MP':'Madhya Pradesh','MH':'Maharashtra',
    'MN':'Manipur','ML':'Meghalaya','MZ':'Mizoram','NL':'Nagaland','OR':'Odisha',
    'PY':'Puducherry','PB':'Punjab','RJ':'Rajasthan','SK':'Sikkim','TN':'Tamil Nadu',
    'TG':'Telangana','TR':'Tripura','UP':'Uttar Pradesh','UT':'Uttarakhand','WB':'West Bengal',
}
SCRIPTS = {
    'en':('English · Latin','LATIN'), 'te':('Telugu','TELUGU'),
    'hi':('Hindi / Marathi · Devanagari','DEVANAGARI'), 'ta':('Tamil','TAMIL'),
    'kn':('Kannada','KANNADA'), 'ml':('Malayalam','MALAYALAM'),
    'bn':('Bengali / Assamese','BENGALI'), 'gu':('Gujarati','GUJARATI'),
    'pa':('Punjabi · Gurmukhi','GURMUKHI'), 'or':('Odia','ORIYA'),
    'ur':('Urdu · Arabic script','ARABIC'), 'ja':('Japanese · Kana','HIRAGANA KATAKANA'),
    'ko':('Korean','HANGUL'), 'zh':('Chinese · Han','CJK')
}


def scope(geo, state, language):
    if state and (geo!='IN' or state not in INDIA):
        raise ValueError('Select a supported Indian state or choose All states.')
    if language!='all' and language not in SCRIPTS:
        raise ValueError('Select a language from the list.')
    return f'IN-{state}' if state else geo


def matches(term, language):
    if language=='all':
        return True
    letters={unicodedata.name(ch,'').split(' ')[0] for ch in term if ch.isalpha()}
    if language=='en':
        return letters=={'LATIN'}
    return bool(letters.intersection(SCRIPTS[language][1].split()))
